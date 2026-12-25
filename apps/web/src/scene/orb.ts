/**
 * Scène de l'orbe : three.js seul, sans React ni HUD (réutilisable plus tard en WebXR).
 */
import type { OrbState } from '@jarvis/shared';
import * as THREE from 'three';
import { EffectComposer } from 'three/addons/postprocessing/EffectComposer.js';
import { RenderPass } from 'three/addons/postprocessing/RenderPass.js';
import { UnrealBloomPass } from 'three/addons/postprocessing/UnrealBloomPass.js';
import { fragmentShader, vertexShader } from './shaders';

export const ORB_STATES: OrbState[] = ['idle', 'listening', 'thinking', 'working', 'speaking', 'confirm', 'error'];

export interface OrbInputs {
  /** Volume instantané 0..1 (micro ou voix). */
  level: () => number;
  /** 16 bandes de fréquences 0..1. */
  bins: (out: Float32Array) => void;
}

export function createOrb(canvas: HTMLCanvasElement, inputs: OrbInputs) {
  const phone = Math.min(window.innerWidth, window.innerHeight) < 600;
  const reduced = window.matchMedia('(prefers-reduced-motion: reduce)').matches;
  const max = phone ? 25_000 : 80_000;
  const target = phone ? 30 : 60;

  const renderer = new THREE.WebGLRenderer({ canvas, antialias: false, powerPreference: 'high-performance' });
  let dpr = Math.min(window.devicePixelRatio, 1.5);
  renderer.setClearColor(0x000000, 1);
  THREE.ColorManagement.enabled = false;
  const scene = new THREE.Scene();
  const camera = new THREE.PerspectiveCamera(42, 1, 0.1, 20);
  camera.position.z = 4.2;

  const positions = new Float32Array(max * 3);
  const seeds = new Float32Array(max * 4);
  for (let i = 0; i < max; i++) {
    const z = Math.random() * 2 - 1;
    const a = Math.random() * Math.PI * 2;
    const r = Math.sqrt(1 - z * z);
    positions.set([r * Math.cos(a), r * Math.sin(a), z], i * 3);
    seeds.set([Math.random(), Math.random(), Math.random(), Math.random()], i * 4);
  }
  const geometry = new THREE.BufferGeometry();
  geometry.setAttribute('position', new THREE.BufferAttribute(positions, 3));
  geometry.setAttribute('seed', new THREE.BufferAttribute(seeds, 4));
  const uniforms = {
    uTime: { value: 0 }, uLevel: { value: 0 }, uDpr: { value: dpr }, uBeams: { value: 1 },
    uSize: { value: phone ? 2.4 : 2.1 },
    uExposure: { value: 1 },
    uW: { value: [1, 0, 0, 0, 0, 0, 0] },
    uBins: { value: new Float32Array(16) },
  };
  const material = new THREE.ShaderMaterial({ uniforms, vertexShader, fragmentShader, transparent: true, depthWrite: false, depthTest: false, blending: THREE.AdditiveBlending });
  const points = new THREE.Points(geometry, material);
  points.frustumCulled = false;
  scene.add(points);

  // Anneau segmenté (veille) et orbites en lignes additives (réflexion, validation).
  const line = (color: number, pts: THREE.Vector3[]) => {
    const l = new THREE.LineSegments(new THREE.BufferGeometry().setFromPoints(pts), new THREE.LineBasicMaterial({ color, transparent: true, opacity: 0, blending: THREE.AdditiveBlending, depthWrite: false }));
    scene.add(l);
    return l;
  };
  const arc = (rx: number, ry: number, segments: number, gap = 0) => {
    const pts: THREE.Vector3[] = [];
    for (let i = 0; i < segments; i++) {
      if (gap && i % gap === 0) continue;
      for (const j of [i, i + 1]) pts.push(new THREE.Vector3(Math.cos((j / segments) * Math.PI * 2) * rx, Math.sin((j / segments) * Math.PI * 2) * ry, 0));
    }
    return pts;
  };
  const ring = line(0x2f7bff, arc(1.42, 1.42, 180, 9));
  const ringOuter = line(0x2f7bff, arc(1.5, 1.5, 120, 3));
  const orbits = [0, 1, 2].map((k) => {
    const o = line(0x5fe3ff, arc(1.04 + k * 0.07, 1.04 + k * 0.07, 160));
    o.rotation.set(0.9 + k * 0.7, k * 1.1, 0);
    return o;
  });
  const ellipses = [0, 1, 2].map((k) => {
    const e = line(0xffc15a, arc(1.22, 0.36 + k * 0.12, 160));
    e.rotation.z = k * 1.05;
    return e;
  });

  // Halo doux derrière la sphère.
  const haloCanvas = document.createElement('canvas');
  haloCanvas.width = haloCanvas.height = 256;
  const ctx = haloCanvas.getContext('2d')!;
  const gradient = ctx.createRadialGradient(128, 128, 0, 128, 128, 128);
  gradient.addColorStop(0, 'rgba(255,255,255,0.55)');
  gradient.addColorStop(0.45, 'rgba(255,255,255,0.14)');
  gradient.addColorStop(1, 'rgba(255,255,255,0)');
  ctx.fillStyle = gradient;
  ctx.fillRect(0, 0, 256, 256);
  const halo = new THREE.Sprite(new THREE.SpriteMaterial({ map: new THREE.CanvasTexture(haloCanvas), transparent: true, opacity: 0.22, depthWrite: false, blending: THREE.AdditiveBlending }));
  halo.scale.setScalar(3);
  halo.renderOrder = -1;
  scene.add(halo);
  const blue = new THREE.Color(0x2f7bff);
  const orange = new THREE.Color(0xff8a1f);

  const composer = new EffectComposer(renderer);
  composer.addPass(new RenderPass(scene, camera));
  const bloom = new UnrealBloomPass(new THREE.Vector2(256, 256), 0.3, 0.4, 0.3);
  composer.addPass(bloom);

  // Les points s'additionnent : moins ils ont de pixels, plus chacun doit être discret.
  const exposure = () => {
    const radius = canvas.clientHeight / (camera.position.z * Math.tan((camera.fov * Math.PI) / 360) * 2);
    return Math.min(1.3, Math.max(0.3, (radius * radius) / (count * 0.24)));
  };

  const resize = () => {
    const w = canvas.clientWidth || 1;
    const h = canvas.clientHeight || 1;
    renderer.setPixelRatio(dpr);
    renderer.setSize(w, h, false);
    composer.setPixelRatio(dpr);
    composer.setSize(w, h);
    camera.aspect = w / h;
    // L'orbe garde une marge quel que soit le format.
    camera.position.z = 4.2 * Math.max(1, 0.95 / camera.aspect);
    camera.updateProjectionMatrix();
  };
  const observer = new ResizeObserver(resize);
  observer.observe(canvas);
  resize();

  let state: OrbState = 'idle';
  const weights = uniforms.uW.value;
  const velocity = new Array(7).fill(0) as number[];
  let count = max;
  let level = 0;
  let beams = 1;
  let beamTarget = 1;
  const bins = new Float32Array(16);
  let last = performance.now();
  let time = 0;
  let frames = 0;
  let windowStart = last;
  let fps = target;
  let slow = 0;
  let frame = 0;

  const render = (nowMs: number) => {
    frame = requestAnimationFrame(render);
    const dt = Math.min(0.05, (nowMs - last) / 1000);
    last = nowMs;
    time += dt * (reduced ? 0.25 : 1);

    const active = ORB_STATES.indexOf(state);
    for (let i = 0; i < 7; i++) {
      // Ressort amorti : interruptible à tout moment. ~900 ms vers la validation.
      const stiffness = i === 5 ? 26 : 48;
      velocity[i]! += (((i === active ? 1 : 0) - weights[i]!) * stiffness - velocity[i]! * 2 * Math.sqrt(stiffness) * 0.95) * dt;
      weights[i] = Math.max(0, weights[i]! + velocity[i]! * dt);
    }
    const raw = inputs.level();
    level += (raw - level) * Math.min(1, dt * (raw > level ? 28 : 9));
    inputs.bins(bins);
    const smoothed = uniforms.uBins.value;
    for (let i = 0; i < 16; i++) smoothed[i]! += (bins[i]! - smoothed[i]!) * Math.min(1, dt * 18);
    beams += (beamTarget - beams) * Math.min(1, dt * 6);
    uniforms.uTime.value = time;
    uniforms.uLevel.value = level;
    uniforms.uBeams.value = Math.round(beams);

    const [w0, , w2, , w4, w5, w6] = weights as [number, number, number, number, number, number, number];
    const warm = Math.min(1, w5 + w6);
    (ring.material as THREE.LineBasicMaterial).opacity = w0 * 0.34;
    (ringOuter.material as THREE.LineBasicMaterial).opacity = w0 * 0.16;
    ring.rotation.z = time * 0.05;
    ringOuter.rotation.z = -time * 0.03;
    orbits.forEach((o, k) => { (o.material as THREE.LineBasicMaterial).opacity = w2 * 0.28; o.rotation.y = k * 1.1 + time * (0.25 + k * 0.1); });
    ellipses.forEach((e, k) => { (e.material as THREE.LineBasicMaterial).opacity = w5 * 0.22; e.rotation.z = k * 1.05 + time * 0.04; });
    points.rotation.y = time * 0.07 * (w0 + w4);
    halo.material.color.copy(blue).lerp(orange, warm);
    halo.material.opacity = 0.05 + w4 * level * 0.14 + w5 * 0.015;
    bloom.strength = 0.26 + w4 * level * 0.4 + warm * 0.08;
    uniforms.uExposure.value = exposure();
    composer.render();

    frames++;
    if (nowMs - windowStart >= 2000) {
      fps = (frames * 1000) / (nowMs - windowStart);
      frames = 0;
      windowStart = nowMs;
      // Baisse automatique : densité d'abord, puis résolution.
      slow = fps < target * 0.85 && !document.hidden ? slow + 1 : 0;
      if (slow >= 2) {
        slow = 0;
        if (count > 8000) count = Math.max(8000, Math.floor(count * 0.75));
        else if (dpr > 1) { dpr = 1; uniforms.uDpr.value = 1; resize(); }
        geometry.setDrawRange(0, count);
      }
    }
  };
  frame = requestAnimationFrame(render);

  return {
    setState(next: OrbState) { state = next; },
    setBeams(n: number) { beamTarget = Math.max(1, n); },
    stats: () => ({ fps: Math.round(fps), particles: count, dpr, state, weights: weights.map((w) => Number(w.toFixed(2))) }),
    dispose() {
      cancelAnimationFrame(frame);
      observer.disconnect();
      geometry.dispose();
      material.dispose();
      composer.dispose();
      renderer.dispose();
    },
  };
}
export type Orb = ReturnType<typeof createOrb>;
