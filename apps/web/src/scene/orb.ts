/**
 * Jarvis × Orbite — un seul canevas plein écran, derrière toutes les vues.
 * L'orbe glisse d'une place à l'autre (setLayout), s'oriente à la souris, et se
 * divise en une cellule par agent. Aucun appel réseau, aucun accès au micro.
 * Vérification après connexion : ?orbe=idle, ?orbe=listening, ?orbe=confirm…
 */
import type { OrbState } from '@jarvis/shared';
import * as THREE from 'three';

export const ORB_STATES: OrbState[] = [
  'idle',
  'listening',
  'thinking',
  'working',
  'speaking',
  'confirm',
  'error',
];
export interface OrbInputs {
  level: () => number;
  bins: (out: Float32Array) => void;
}
/** Place de l'orbe en pixels ; `cells` > 0 le divise en autant d'agents autour de Jarvis. */
export interface OrbLayout { x: number; y: number; diameter: number; cells: number }
export const MAX_CELLS = 7;
/** Centre d'une cellule, en rayons de l'orbe (y vers le haut). 0 = Jarvis. */
export function cellCenter(k: number, cells: number) {
  if (!k) return { x: 0, y: 0 };
  const a = Math.PI / 2 - ((k - 1) / cells) * 2 * Math.PI;
  return { x: Math.cos(a) * 0.98, y: Math.sin(a) * 0.86 };
}
/** Teintes des agents, proches de la glace : on les distingue sans carnaval. */
export const CELL_TINTS = ['#dcebff', '#a99bff', '#6fd6ff', '#7cf0cb', '#ffc58c', '#ff9fc6', '#9fc0ff', '#d9f58f'];
type SceneFrame = {
  /** Centre en pixels CSS et échelle par rapport au diamètre de base. */
  x: number;
  y: number;
  scale: number;
  split: number;
  cells: number;
  hot: number[];
  turn: [number, number];
  pulse: number;
  kick: number;
  time: number;
  weights: number[];
  bins: Float32Array;
  level: number;
  beams: number;
  state: OrbState;
};

const tau = 2 * Math.PI;
const limit = (n: number) => Math.min(1, Math.max(0, Number.isFinite(n) ? n : 0));
function sequence(seed: number) {
  return () => (seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0) / 4294967296;
}

// Une texture fixe pour le ciel. Les bords s'effacent sur le noir de Jarvis.
function sky(width: number, height: number, dpr: number) {
  const canvas = document.createElement('canvas');
  const ratio = Math.min(dpr, 2000 / Math.max(width, height));
  canvas.width = Math.ceil(width * ratio);
  canvas.height = Math.ceil(height * ratio);
  const ctx = canvas.getContext('2d')!;
  ctx.scale(ratio, ratio);
  ctx.fillStyle = '#020306';
  ctx.fillRect(0, 0, width, height);
  let seed = 5432;
  const random = () => (seed = Math.imul(16807, seed) >>> 0) / 4294967296;
  for (let i = 0; i < (width * height) / 1500; i++) {
    const x = random() * width,
      y = random() * height;
    const radius = 0.23 + Math.pow(random(), 7) * 0.83;
    ctx.globalAlpha = (0.1 + Math.pow(random(), 2) * 0.65) ;
    ctx.fillStyle = '#cadaef';
    ctx.beginPath();
    ctx.arc(x, y, radius, 0, 2 * Math.PI);
    ctx.fill();
    if (random() > 0.985) {
      const glow = ctx.createRadialGradient(x, y, 0, x, y, 5);
      glow.addColorStop(0, '#f0f9ff');
      glow.addColorStop(0.15, '#c1dfffaa');
      glow.addColorStop(1, '#86b6ff00');
      ctx.fillStyle = glow;
      ctx.fillRect(x - 6, y - 6, 12, 12);
    }
  }
  return canvas;
}

// La coque animée, ses filaments et sa poussière suivent les équations d’Orbite.
// Les autres états conservent les formes fonctionnelles des shaders de Jarvis.
const vertex = /* glsl */ `
  attribute vec4 seed;
  uniform float seconds, energy, density, pixel, uBeams;
  uniform float uW[7], uBins[16];
  uniform vec3 place;
  uniform vec2 turn;
  uniform float split, cells, pulse, kick, hot[8];
  uniform vec3 tints[8];
  attribute float cell;
  varying vec3 tint;
  varying float opacity;
  varying float light;
  mat2 rot(float a) { return mat2(cos(a),sin(a),-sin(a),cos(a)); }
const float TAU = 6.28318530718;
const vec3 BLUE = vec3(0.36, 0.56, 0.98);
const vec3 CYAN = vec3(0.62, 0.88, 1.0);
const vec3 WHITE = vec3(0.863, 0.922, 1.0);
const vec3 ORANGE = vec3(1.0, 0.541, 0.122);
const vec3 GOLD = vec3(1.0, 0.757, 0.353);

// Écoulement ABC : sans divergence (type curl) et très bon marché.
vec3 flow(vec3 p, float t) {
  return vec3(sin(p.z + t) + cos(p.y - t * 0.7), sin(p.x + t * 0.9) + cos(p.z + t * 0.4), sin(p.y - t * 0.6) + cos(p.x - t));
}
// Plis de la surface : ondes croisées déformées par l'écoulement.
float folds(vec3 n, float t, float freq) {
  vec3 q = n * freq + flow(n * 2.1, t * 0.6) * 0.55;
  return (sin(q.x + t) * sin(q.y - t * 0.8) + sin(q.z * 1.7 + t * 0.5) * 0.6) / 1.6;
}
vec3 tilt(vec3 p, float a, float b) {
  float ca = cos(a), sa = sin(a), cb = cos(b), sb = sin(b);
  p = vec3(p.x, p.y * ca - p.z * sa, p.y * sa + p.z * ca);
  return vec3(p.x * cb + p.z * sb, p.y, -p.x * sb + p.z * cb);
}


  void main() {
    // Chaque grain appartient à une cellule ; il s'y rend à son heure quand l'orbe se divise.
    float k0 = min(floor(cell * (cells + 1.)), cells);
    int ki = int(k0);
    float go = smoothstep(0., 1., clamp(split * 1.5 - seed.z * .5, 0., 1.)) * step(.5, cells);
    float heat = hot[ki] * go;
    float t = seconds + k0 * 5. * go;
    float uLevel = energy;
    // Une part des grains garde le corps : l'orbe reste vivant pendant qu'il écoute, réfléchit ou agit.
    float body = step(fract(cell * 37.), .5);
    float busy = uW[1] + uW[2] + uW[3];
    vec3 p = vec3(0.);
    vec3 col = vec3(0.);
    float alpha = 0.;
    float size = 1.3 + seed.z*.9;
    light = 0.;
    float shell = uW[0] + uW[4] + body * busy;
    if (shell > .0001) {
    float a = position.x;
    float b = position.y;
    float layer = position.z;
    float spread = seed.w;
    float phase = .20*t;
    float filament = step(.5,layer) * (1.-step(1.5,layer));
    float mist = step(1.5,layer);

    // Flow around the latitude of the shell with a slowly precessing axis.
    a += phase * (.55 + .28*mist);
    b += filament * (.20*sin(2.*a + .57*t + spread*1.3) +
                       .12*cos(3.*a - .36*t + spread*1.4));
    vec3 d = vec3(cos(a)*cos(b),sin(b),sin(a)*cos(b));
    d.xy = rot(.28 + .16*cos(t*.28)) * d.xy;
    d.zy = rot(.26 + .24*sin(t*.32)) * d.zy;
    float field = sin(4.8*d.y+2.1*d.x+t*.65)*cos(3.3*d.z - t*.48)
                + .53*cos(6.*d.x-3.4*d.z-t*.7)*sin(6.*d.y + t*.82)
                + .24*sin(12.*d.z+10.*d.x+3.*d.y+1.1*t);
    float lace = sin(13.*d.x+3.*d.y+t*.4)*cos(11.*d.y+6.*d.z-t*.67);
    float jitter = (seed.x-.5)*(.096+.24*energy) * (1.-.83*filament);
    float r = 1. + (.067+energy*.048+.07*go+.06*heat)*field + .024*lace + jitter;
    r += .013*sin(t*1.65) + energy*.04*sin(t*6.+d.y*5.);
    r += mist*(.59*pow(spread,3.) + .09*sin(t*.45+seed.y*20.));

    // Clic : une onde parcourt la coque.
    r += pulse * .16 * sin(9.*d.y - kick*9.) * exp(-kick*1.6);
    p = d*r*shell*mix(1., .74, body*busy);
    float rim = pow(1.-abs(d.z),2.);
    float flicker = .72+.28*sin(seed.y*45.+t*(.55+seed.x*.9));
    float side = clamp(.55+.38*field+.21*lace,.17,1.);
    float intensity = (.26 + rim*.87 + max(d.z,0.)*.18)*(.43+.68*side);
    intensity = mix(intensity,(.28+.96*side)*(.47+.53*smoothstep(-.6,.2,d.z)),filament);
    intensity = mix(intensity, (.16+.66*pow(seed.y,5.))*(1.-spread*.46), mist);

    alpha = (intensity * (.26 + .94*seed.y) * flicker + .11*energy*seed.y) * shell;
    light = smoothstep(.982,1.,seed.y) * (.32+rim*.68) * shell;
    float s = (.87 + 1.51*pow(seed.y,2.) + rim*.32) * (1.-.28*filament);
    size = mix(size,(s+light*3.5)*(1.+.22*energy),shell);
    vec3 ice = mix(vec3(.55,.71,.95),vec3(.96,.99,1.),.21+side*.52+seed.y*.27);
    col = ice*(uW[0] + body*busy) + mix(ice,CYAN,.22+.45*energy)*uW[4];
    }
    vec3 n = vec3(cos(position.x)*cos(position.y),sin(position.y),sin(position.x)*cos(position.y));
    float dust = step(.965,seed.w);
  // Écoute : noyau cyan et rayons pointillés pilotés par les fréquences du micro
  if (uW[1] > 0.001 && body < .5) {
    vec3 q; vec3 c; float a;
    if (seed.x < 0.38) {
      q = n * (0.36 + 0.05 * folds(n, t * 2.0, 4.0) + uLevel * 0.12);
      c = mix(BLUE, CYAN, seed.y); a = 0.16;
    } else {
      float ray = floor(seed.y * 96.0);
      float ang = ray / 96.0 * TAU;
      int bin = int(mod(ray, 16.0));
      float len = 0.34 + 0.12 * abs(sin(ray * 0.53 + t * 1.7)) + uBins[bin] * 0.39;
      float along = floor(seed.z * 26.0) / 26.0;
      float r = 0.55 + along * len;
      // Pointillés.
      r = 0.55 + floor((r - 0.55) / 0.05) * 0.05 + seed.w * 0.014;
      q = vec3(cos(ang) * r, sin(ang) * r, (seed.w - 0.5) * 0.04);
      c = mix(CYAN, BLUE, along); a = 0.85 * (1.0 - along * 0.6);
    }
    p += q * uW[1]; col += c * uW[1]; alpha += a * uW[1];
  }

  // Réflexion : les particules quittent la sphère et suivent des orbites croisées
  if (uW[2] > 0.001 && body < .5) {
    float k = floor(seed.x * 6.0);
    float a = seed.y * TAU + t * (0.5 + 0.09 * k) * (mod(k, 2.0) < 0.5 ? 1.0 : -1.0);
    float r = 0.92 + 0.07 * k / 6.0 + (seed.z - 0.5) * 0.035 + dust * 0.25;
    vec3 q = tilt(vec3(cos(a) * r, sin(a) * r, (seed.w - 0.5) * 0.04), 0.55 + k * 0.52, k * 1.05 + t * 0.12);
    float head = pow(fract(seed.y * 3.0), 6.0);
    p += q * uW[2]; col += mix(BLUE, CYAN, head) * uW[2]; alpha += (0.4 + head * 0.55) * uW[2];
  }

  // Travail : un faisceau par connecteur réellement appelé, extrémités orange
  if (uW[3] > 0.001 && body < .5) {
    float beams = max(uBeams, 1.0);
    float k = floor(seed.x * beams);
    float u = fract(seed.y + t * (0.16 + seed.z * 0.1));
    float ang = k / beams * TAU + 0.6;
    vec3 end = vec3(cos(ang) * 1.32, sin(ang) * 1.02, sin(k * 2.4) * 0.45);
    vec3 mid = vec3(cos(ang + 0.9) * 0.6, sin(ang + 0.9) * 0.75, 0.35);
    vec3 q = mix(mix(vec3(0.0), mid, u), mix(mid, end, u), u);
    float spread = 0.02 + 0.09 * u * u;
    q += vec3(cos(seed.w * TAU), sin(seed.w * TAU), cos(seed.z * TAU)) * spread * sqrt(seed.z);
    if (seed.w < 0.25) q = n * (0.34 + 0.03 * folds(n, t * 2.0, 4.0));
    float tip = seed.w < 0.25 ? 0.0 : smoothstep(0.68, 0.96, u);
    p += q * uW[3]; col += mix(mix(BLUE, CYAN, u * 0.6), ORANGE, tip) * uW[3]; alpha += (seed.w < 0.25 ? 0.14 : 0.38 + tip * 0.45) * uW[3];
  }

  // Validation : ellipses ambre, attente calme
  if (uW[5] > 0.001) {
    float k = floor(seed.x * 5.0);
    float a = seed.y * TAU + t * 0.09 * (mod(k, 2.0) < 0.5 ? 1.0 : -1.0);
    vec3 q = vec3(cos(a) * (1.12 - 0.06 * k), sin(a) * (0.34 + 0.09 * k), 0.0);
    q.xy = mat2(cos(k * 0.62), sin(k * 0.62), -sin(k * 0.62), cos(k * 0.62)) * q.xy;
    q += n * (seed.z * seed.z * 0.035);
    if (seed.w < 0.14) q = n * 0.2;
    float pulse = 0.82 + 0.18 * sin(t * 1.3 - k);
    p += q * uW[5]; col += mix(ORANGE, GOLD, seed.z) * pulse * uW[5]; alpha += 0.62 * uW[5];
  }

  // Erreur : filaments ambre qui se contractent
  if (uW[6] > 0.001) {
    float k = floor(seed.x * 22.0);
    float u = seed.y;
    vec3 axis = normalize(vec3(sin(k * 7.1), cos(k * 3.7), sin(k * 5.3 + 1.0)));
    float contract = 0.62 + 0.06 * sin(t * 2.2);
    vec3 q = axis * u * contract * 1.3 + flow(axis * 3.0 + u * 4.0, t * 0.7) * 0.085 * u + n * seed.z * 0.012;
    p += q * uW[6]; col += mix(GOLD, ORANGE, u) * uW[6]; alpha += 0.55 * (1.0 - u * 0.4) * uW[6];
  }


    p.xz = rot(turn.x) * p.xz;
    p.yz = rot(turn.y) * p.yz;
    float an = 1.5707963 - (k0 - 1.) / max(cells, 1.) * TAU;
    vec3 home = k0 < .5 ? vec3(0.) : vec3(cos(an) * .98, sin(an) * .86, 0.);
    p = mix(p, p * (k0 < .5 ? .40 : .36 + .05 * heat) + home, go);
    // Un souffle au milieu du trajet : la matière s'étire au lieu de sauter.
    p += flow(p * 2.3 + seed.xyz, seconds * .6) * .10 * go * (1. - go) * 4. * seed.y;
    tint = mix(col, col * tints[ki] * 1.25, go * .85);
    opacity = alpha * density * mix(.36,1.,shell) * mix(1., 1.5 + .9 * heat, go);
    gl_Position = projectionMatrix * modelViewMatrix * vec4(p,1.);
    gl_Position.xy = gl_Position.xy * place.z + place.xy * gl_Position.w;
    gl_PointSize = max(1., pixel * size * mix(1., .78, go) * clamp(place.z, .55, 1.15));
  }`;
const fragment = /* glsl */ `
  varying vec3 tint;
  varying float opacity;
  varying float light;
  void main() {
    float d = length(gl_PointCoord-.5)*2.;
    if (d>1.) discard;
    float alpha = (1.-smoothstep(.18,1.,d)) * opacity;
    alpha += light*.28*exp(-4.*d*d);
    gl_FragColor = vec4(tint,min(1.,alpha));
  }`;

// Accumulate light while preserving the alpha channel for passthrough.
const blend = {
  transparent: true,
  blending: THREE.CustomBlending,
  blendSrc: THREE.SrcAlphaFactor,
  blendDst: THREE.OneFactor,
  blendSrcAlpha: THREE.OneFactor,
  blendDstAlpha: THREE.OneMinusSrcAlphaFactor,
  depthWrite: false,
  depthTest: false,
} as const;
function particles() {
  const rand = sequence(278);
  const xyz: number[] = [],
    seed: number[] = [],
    cell: number[] = [];
  // Interleave strata so the draw range can shrink on a headset.
  for (let i = 0; i < 79000; i++) {
    const group = i % 10;
    const layer = group < 6 ? 0 : group < 9 ? 1 : 2;
    let y = Math.asin(rand() * 2 - 1),
      spread = rand();
    if (layer === 1) {
      const strand = Math.floor(rand() * 5);
      spread = strand / 4;
      y = [-0.93, -0.38, 0.015, 0.49, 1.0][strand] + (rand() - 0.5) * (0.02 + rand() * 0.19);
    }
    xyz.push(tau * rand(), y, layer);
    seed.push(rand(), rand(), rand(), spread);
    cell.push(rand());
  }
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute(xyz, 3));
  g.setAttribute('seed', new THREE.Float32BufferAttribute(seed, 4));
  g.setAttribute('cell', new THREE.Float32BufferAttribute(cell, 1));
  return g;
}

function ring(uniforms: Record<string, THREE.IUniform>) {
  // A true tilted orbit, with softer light behind the shell.
  const group = new THREE.Group();
  const positions: number[] = [];
  for (let i = 0; i < 512; i++) positions.push((i / 512) * tau, 0, 0);
  const path = new THREE.BufferGeometry();
  path.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3));
  const body = /* glsl */ `
    uniform float seconds, pixel, uW[7], split;
    uniform vec3 place;
    uniform vec2 turn;
    varying float strength;
    void main(){
      float t = seconds;
      float theta = position.x;
      #ifdef SATELLITE
        theta += t*.105;
      #endif
      float radius = 1.49;
      vec3 p = vec3(radius*cos(theta), .465*sin(theta),1.40*sin(theta));
      float a = .314 + .072*sin(.16*t);
      p.xy = mat2(cos(a),sin(a),-sin(a),cos(a))*p.xy;
      p.xz = mat2(cos(turn.x),sin(turn.x),-sin(turn.x),cos(turn.x))*p.xz;
      p.yz = mat2(cos(turn.y),sin(turn.y),-sin(turn.y),cos(turn.y))*p.yz;
      strength = (uW[0]+uW[4]+.35*(uW[1]+uW[2]+uW[3])) * (1.-split) * mix(.09,1.,smoothstep(-1.35,.6,p.z));
      gl_Position = projectionMatrix * modelViewMatrix * vec4(p,1.);
      gl_Position.xy = gl_Position.xy * place.z + place.xy * gl_Position.w;
      #ifdef SATELLITE
        gl_PointSize = pixel * position.y * clamp(place.z, .5, 1.1);
      #endif
    }`;
  group.add(
    new THREE.LineLoop(
      path,
      new THREE.ShaderMaterial({
        ...blend,
        uniforms,
        vertexShader: body,
        fragmentShader: `varying float strength;
      void main(){gl_FragColor=vec4(.73,.84,.98,.38*strength);}`,
      }),
    ),
  );
  const satellites = new THREE.BufferGeometry();
  satellites.setAttribute(
    'position',
    new THREE.Float32BufferAttribute([0.33, 22, 0, 2.89, 28, 0, 1.29, 10, 0, 4.98, 14, 0], 3),
  );
  const lights = new THREE.Points(
    satellites,
    new THREE.ShaderMaterial({
      ...blend,
      uniforms,
      defines: { SATELLITE: 1 },
      vertexShader: body,
      fragmentShader: `varying float strength; void main(){
      vec2 p=gl_PointCoord-.5;
      float r=length(p);
      float h=1.-smoothstep(.055,.106,r)+.52*exp(-r*7.)*(1.-smoothstep(.38,.5,r));
      gl_FragColor=vec4(.92,.98,1.,h*strength);}`,
    }),
  );
  lights.frustumCulled = false;
  group.add(lights);
  group.children[0].frustumCulled = false;
  return group;
}

function webgl(canvas: HTMLCanvasElement, context: WebGL2RenderingContext, frame: SceneFrame) {
  const renderer = new THREE.WebGLRenderer({ canvas, context, alpha: true, antialias: true });
  renderer.setClearColor(0, 0);
  const scene = new THREE.Scene();
  const camera = new THREE.PerspectiveCamera(32, 1, 0.03, 50);
  // Même perspective qu'Orbite avec une sphère de 44 % de la hauteur d'écran.
  camera.position.z = 1 / (0.44 * Math.tan((16 * Math.PI) / 180));
  const uniforms = {
    seconds: { value: 0 },
    energy: { value: 0 },
    density: { value: 1.13 },
    pixel: { value: 1 },
    uW: { value: frame.weights },
    uBins: { value: frame.bins },
    uBeams: { value: 1 },
    place: { value: new THREE.Vector3(0, 0, 1) },
    turn: { value: new THREE.Vector2() },
    split: { value: 0 },
    cells: { value: 0 },
    pulse: { value: 0 },
    kick: { value: 0 },
    hot: { value: frame.hot },
    tints: { value: CELL_TINTS.map((c) => { const t = new THREE.Color().setStyle(c, THREE.LinearSRGBColorSpace); return new THREE.Vector3(t.r, t.g, t.b); }) },
  };
  const geometry = particles();
  const cloud = new THREE.Points(
    geometry,
    new THREE.ShaderMaterial({
      ...blend,
      uniforms,
      vertexShader: vertex,
      fragmentShader: fragment,
    }),
  );
  cloud.frustumCulled = false;
  scene.add(cloud, ring(uniforms));
  let texture: THREE.CanvasTexture | undefined;
  return {
    renderer: 'webgl' as const,
    resize(width: number, height: number, diameter: number, dpr: number, cap: number) {
      renderer.setPixelRatio(dpr);
      renderer.setSize(width, height, false);
      camera.aspect = width / height;
      camera.fov = (360 / Math.PI) * Math.atan(height / (diameter * camera.position.z));
      camera.updateProjectionMatrix();
      texture?.dispose();
      texture = new THREE.CanvasTexture(sky(width, height, dpr));
      texture.colorSpace = THREE.SRGBColorSpace;
      texture.generateMipmaps = false;
      texture.minFilter = THREE.LinearFilter;
      scene.background = texture;
      const pixel = dpr * Math.max(0.66, Math.min(1.35, diameter / 411));
      const densityScale = Math.min(1, diameter / 272) ** 2;
      const count = Math.max(2600, Math.floor(cap * densityScale));
      geometry.setDrawRange(0, count);
      uniforms.pixel.value = pixel;
      uniforms.density.value = 1.13 * Math.min(2.2, Math.sqrt(79000 / cap)) * Math.min(1, pixel);
      return count;
    },
    draw({ time, level, beams, x, y, scale, split, cells, turn, pulse, kick }: SceneFrame) {
      uniforms.place.value.set((2 * x) / canvas.clientWidth - 1, 1 - (2 * y) / canvas.clientHeight, scale);
      uniforms.turn.value.set(turn[0], turn[1]);
      uniforms.split.value = split;
      uniforms.cells.value = cells;
      uniforms.pulse.value = pulse;
      uniforms.kick.value = kick;
      uniforms.seconds.value = time;
      uniforms.energy.value = level;
      uniforms.uBeams.value = beams;
      renderer.render(scene, camera);
    },
    dispose() {
      scene.traverse((node) => {
        if (node instanceof THREE.Points || node instanceof THREE.LineLoop) {
          node.geometry.dispose();
          node.material.dispose();
        }
      });
      texture?.dispose();
      renderer.dispose();
    },
  };
}

function software(canvas: HTMLCanvasElement) {
  const ctx = canvas.getContext('2d', { alpha: true });
  if (!ctx) throw Error('Canvas indisponible');

  const { sin, cos, PI } = Math;
  const tau = 2 * PI;
  const palette: Record<OrbState, string> = {
    idle: '#deedff',
    listening: '#65c9ff',
    thinking: '#c4e3ff',
    working: '#ffbe85',
    speaking: '#bfe8ff',
    confirm: '#ff9f43',
    error: '#ff742a',
  };

  // Même distribution que dans Orbite : coque, filaments et poussière périphérique.
  const random = sequence(274);
  const points = Array.from({ length: 17_000 }, (_, i) => {
    const a = random() * tau;
    const b =
      i % 4 ? Math.asin(2 * random() - 1) : 0.42 * ((i % 5) - 2) + 0.23 * sin(a * 2 + (i % 5)) + random() * 0.08;
    return {
      x: cos(a) * cos(b),
      y: sin(b),
      z: sin(a) * cos(b),
      u: random(),
      wobble: random() - 0.5,
      size: random(),
      mist: i % 10 === 1 ? random() ** 3 * 0.62 : 0,
    };
  });

  let background: HTMLCanvasElement;
  let radius = 0,
    pixel = 1,
    count = 0;
  const orbit = (time: number) => {
    ctx.save();
    ctx.rotate(-0.32 - 0.06 * sin(time * 0.16));
    ctx.lineWidth = 0.7;
    ctx.strokeStyle = '#b8d7f9';
    for (let i = 0; i < 2; i++) {
      ctx.globalAlpha = i ? 0.4 : 0.1;
      ctx.beginPath();
      ctx.ellipse(0, 0, radius * 1.49, radius * 0.47, 0, i * PI, (i + 1) * PI);
      ctx.stroke();
    }
    ctx.shadowBlur = 9;
    ctx.shadowColor = '#bddfff';
    ctx.fillStyle = '#fff';
    for (const a of [0.33, 2.89, 1.29]) {
      const t = a + time * 0.105;
      ctx.globalAlpha = sin(t) > 0 ? 1 : 0.25;
      ctx.beginPath();
      ctx.arc(radius * 1.49 * cos(t), -radius * 0.47 * sin(t), pixel * (a === 1.29 ? 1 : 2), 0, tau);
      ctx.fill();
    }
    ctx.restore();
  };

  return {
    renderer: '2d' as const,
    resize(width: number, height: number, diameter: number, dpr: number) {
      canvas.width = Math.round(width * dpr);
      canvas.height = Math.round(height * dpr);
      background = sky(width, height, dpr);
      radius = diameter / 2;
      pixel = Math.max(0.65, Math.min(1.5, radius / 200));
      count = Math.min(points.length, Math.max(1600, Math.floor(radius * radius * 1.6)));
      return count;
    },
    draw({ time, state, level, beams, bins, x, y, scale, split, cells, hot, turn }: SceneFrame, dpr: number) {
      const w = canvas.width,
        h = canvas.height;
      ctx.setTransform(1, 0, 0, 1, 0, 0);
      ctx.globalCompositeOperation = 'copy';
      ctx.globalAlpha = 1;
      ctx.drawImage(background, 0, 0, w, h);
      ctx.setTransform(dpr * scale, 0, 0, dpr * scale, x * dpr, y * dpr);
      ctx.globalCompositeOperation = 'lighter';
      ctx.fillStyle = palette[state];
      const angle = 0.135 * time + turn[0],
        c = cos(angle),
        s = sin(angle);
      const phase = time * (state === 'thinking' || state === 'working' ? 1.5 : 0.45);
      // Garder les points distincts même dans la petite vue Messages.

      for (let i = 0; i < count; i++) {
        const p = points[i];
        const a = p.x * c + p.z * s;
        const b = p.y;
        const d = p.z * c - p.x * s;
        let px, py;
        let alpha = 0.36;
        if (state === 'confirm' || state === 'thinking') {
          const axis = (i % 5) * 1.24 + phase * 0.13;
          const u = cos(p.u * tau);
          const v = sin(p.u * tau) * (0.29 + 0.35 * sin(axis)) + p.wobble * 0.035;
          px = u * cos(axis) - v * sin(axis);
          py = v * cos(axis) + u * sin(axis);
        } else if (state === 'listening' || state === 'working') {
          const axis =
            state === 'listening' ? ((i % 64) * tau) / 64 : ((i % beams) * tau) / beams + phase + p.u * 0.68;
          const length =
            0.2 +
            p.u *
              (0.55 +
                0.17 * sin(4 * axis + phase) +
                0.15 * level +
                (state === 'listening' ? bins[i % 16] * 0.22 : 0));
          px = length * cos(axis) + 0.014 * a;
          py = length * sin(axis) + 0.014 * b;
        } else {
          const field =
            sin(b * 5 + a * 2 + time * 0.73) * cos(d * 3.6 - time * 0.57) + 0.45 * sin(a * 8 - b * 4 + time);
          const ripple = 1 + (0.068 + level * 0.068) * field + p.wobble * 0.12 + p.mist + 0.012 * sin(time * 1.6);
          const scale = ((state === 'error' ? 0.67 : 1) * ripple) / (1 - d * 0.12);
          px = (a * 0.95 - b * 0.31) * scale;
          py = (b * 0.95 + a * 0.31) * scale;
          alpha = (0.31 + 0.88 * (1 - Math.abs(d)) ** 2) * (0.78 + 0.24 * field);
        }
        if (split > 0.01 && cells) {
          // Tirage indépendant de la position : chaque cellule reçoit une sphère entière.
          const h = Math.sin(i * 12.9898) * 43758.5453;
          const k = Math.floor((h - Math.floor(h)) * (cells + 1));
          const home = cellCenter(k, cells);
          px += (px * 0.38 + home.x - px) * split;
          py += (py * 0.38 + home.y - py) * split;
          alpha *= 1 + hot[k] * split;
          ctx.fillStyle = CELL_TINTS[k];
        }
        const size = pixel * (0.68 + 1.03 * p.size ** 3 + (p.size > 0.992 ? 1 : 0));
        ctx.globalAlpha =
          Math.min(1, alpha * (0.47 + 1.08 * p.size) * (0.85 + 0.15 * sin(42 * p.u + time)));
        ctx.fillRect(radius * px, -radius * py, size, size);
      }
      if ((state === 'idle' || state === 'speaking') && split < 0.05) orbit(time);
    },
    dispose() {
      points.length = 0;
      if (background) background.width = 0;
    },
  };
}

export const orbDiameter = (width: number, height: number) => Math.min(height * (height < 550 ? 0.46 : 0.5), width * (width < 680 ? 0.66 : 0.42));

export function createOrb(canvas: HTMLCanvasElement, inputs: OrbInputs) {
  const frame: SceneFrame = {
    state: 'idle',
    time: 0.8,
    weights: [1, 0, 0, 0, 0, 0, 0],
    bins: new Float32Array(16),
    beams: 1,
    level: 0,
    x: canvas.clientWidth / 2,
    y: canvas.clientHeight / 2,
    scale: 1,
    split: 0,
    cells: 0,
    hot: new Array(MAX_CELLS + 1).fill(0),
    turn: [0, 0],
    pulse: 0,
    kick: 9,
  };
  let layout: OrbLayout | undefined;
  let base = 1;
  const heat = new Array(MAX_CELLS + 1).fill(0);
  const spin: [number, number] = [0, 0];
  let drag: { x: number; y: number; moved: number } | undefined;
  const context = canvas.getContext('webgl2', { alpha: true, antialias: true });
  const engine = context ? webgl(canvas, context, frame) : software(canvas);
  const reduced = window.matchMedia('(prefers-reduced-motion: reduce)');
  const small = Math.min(innerWidth, innerHeight) < 600;
  const target = small || !context ? 30 : 60;
  const spectrum = new Float32Array(16);
  let cap = small ? 50000 : 79000;
  let maxRatio = 2,
    dpr = 1,
    count = 0;
  let request = 0,
    last = 0,
    fps = 0,
    samples = 0,
    start = 0,
    slow = 0;
  let disposed = false,
    lost = false,
    placed = false,
    resizePending = true;
  function queue() {
    if (!request && !disposed && !document.hidden && !lost) request = requestAnimationFrame(render);
  }
  function invalidate() {
    resizePending = true;
    queue();
  }
  function resetClock() {
    if (request) cancelAnimationFrame(request);
    request = last = samples = start = slow = 0;
    queue();
  }
  function onLoss(e: Event) {
    e.preventDefault();
    lost = true;
    resetClock();
  }
  function onRestore() {
    lost = false;
    invalidate();
  }
  function render(now: number) {
    request = 0;
    const still = reduced.matches;
    if (!still && last && now - last < 1000 / target - 1.3) {
      queue();
      return;
    }
    if (resizePending || dpr !== Math.min(devicePixelRatio || 1, maxRatio)) {
      const width = canvas.clientWidth,
        height = canvas.clientHeight;
      if (width < 1 || height < 1) return;
      // Taille de référence : celle de la vue Orbe. Les autres vues ne font que changer d'échelle.
      base = orbDiameter(width, height);
      const diameter = base;
      dpr = Math.min(devicePixelRatio || 1, maxRatio);
      count = engine.resize(width, height, diameter, dpr, cap);
      resizePending = false;
    }
    // Fenêtre masquée ou bridée par le navigateur : ce n'est pas une machine lente, on ne dégrade rien.
    if (last && now - last > 200) { samples = 0; start = now; slow = 0; }
    const dt = last ? Math.min(0.08, Math.max(0, (now - last) / 1000)) : 1 / 60;
    last = now;
    if (!start) start = now;
    const energy = still ? 0 : limit(inputs.level());
    frame.level = still
      ? 0
      : frame.level + (energy - frame.level) * (1 - Math.exp(-dt * (energy > frame.level ? 28 : 9)));
    if (!still) {
      // Il s'anime plus vite quand il réfléchit ou agit.
      frame.time += dt * (1 + 0.74 * frame.level + 0.9 * (frame.weights[2] + frame.weights[3]));
      inputs.bins(spectrum);
    }
    for (let i = 0; i < 16; i++) {
      frame.bins[i] = still ? 0 : frame.bins[i] + (limit(spectrum[i]) - frame.bins[i]) * (1 - Math.exp(-dt * 18));
    }
    // Déplacements : ressort amorti, jamais de saut entre deux vues.
    const to = layout ?? { x: canvas.clientWidth / 2, y: canvas.clientHeight / 2, diameter: base, cells: 0 };
    const glide = still || !placed ? 1 : 1 - Math.exp(-dt * 4.2);
    placed = true;
    frame.x += (to.x - frame.x) * glide;
    frame.y += (to.y - frame.y) * glide;
    frame.scale += (to.diameter / base - frame.scale) * glide;
    // Le nombre de cellules ne change qu'une fois l'orbe rassemblé.
    if (to.cells && (frame.split < 0.02 || !frame.cells)) frame.cells = to.cells;
    const apart = to.cells && to.cells === frame.cells ? 1 : 0;
    frame.split += (apart - frame.split) * (still ? 1 : 1 - Math.exp(-dt * 2.6));
    for (let i = 0; i <= MAX_CELLS; i++) frame.hot[i] += (heat[i] - frame.hot[i]) * (still ? 1 : 1 - Math.exp(-dt * 5));
    if (!still) {
      frame.kick += dt;
      for (const i of [0, 1] as const) {
        frame.turn[i] += spin[i] * dt;
        spin[i] *= Math.exp(-dt * 1.6);
      }
      // Il revient doucement d'aplomb, sinon l'orbite finit de travers.
      if (!drag) frame.turn[1] *= Math.exp(-dt * 0.5);
    }
    const active = to.cells ? (frame.state === 'speaking' ? 4 : 0) : ORB_STATES.indexOf(frame.state);
    const fade = still ? 1 : 1 - Math.exp(-dt * (active === 5 ? 5.5 : 8));
    for (let i = 0; i < 7; i++) frame.weights[i] += ((i === active ? 1 : 0) - frame.weights[i]) * fade;
    engine.draw(frame, dpr);
    if (still) {
      fps = 0;
      return;
    }
    samples++;
    if (now - start >= 2000) {
      fps = Math.round((samples * 1000) / (now - start));
      samples = 0;
      start = now;
      slow = fps < target * 0.78 ? slow + 1 : 0;
      if (slow >= 2 && context && (cap > 18000 || dpr > 1)) {
        // Réduire d'abord le nombre de points, puis la résolution.
        if (cap > 18000) cap = Math.max(18000, Math.floor(cap * 0.78));
        else maxRatio = 1;
        slow = 0;
        resizePending = true;
      }
    }
    queue();
  }
  // Glisser pour l'orienter, cliquer pour le faire réagir.
  const down = (e: PointerEvent) => { drag = { x: e.clientX, y: e.clientY, moved: 0 }; canvas.setPointerCapture(e.pointerId); };
  const move = (e: PointerEvent) => {
    if (!drag) return;
    const dx = e.clientX - drag.x, dy = e.clientY - drag.y;
    drag = { x: e.clientX, y: e.clientY, moved: drag.moved + Math.abs(dx) + Math.abs(dy) };
    frame.turn[0] += dx * 0.006;
    frame.turn[1] = Math.max(-1.2, Math.min(1.2, frame.turn[1] + dy * 0.006));
    spin[0] = dx * 0.12;
    queue();
  };
  const up = () => {
    if (drag && drag.moved < 6) { frame.pulse = 1; frame.kick = 0; }
    drag = undefined;
  };
  canvas.addEventListener('pointerdown', down);
  canvas.addEventListener('pointermove', move);
  canvas.addEventListener('pointerup', up);
  canvas.addEventListener('pointercancel', up);
  const observer = new ResizeObserver(invalidate);
  observer.observe(canvas);
  window.addEventListener('resize', invalidate);
  document.addEventListener('visibilitychange', resetClock);
  reduced.addEventListener('change', resetClock);
  canvas.addEventListener('webglcontextlost', onLoss);
  canvas.addEventListener('webglcontextrestored', onRestore);
  queue();
  return {
    setState(next: OrbState) {
      if (ORB_STATES.includes(next) && next !== frame.state) {
        frame.state = next;
        queue();
      }
    },
    setBeams(n: number) {
      const next = Number.isFinite(n) ? Math.max(1, Math.floor(n)) : 1;
      if (next !== frame.beams) {
        frame.beams = next;
        queue();
      }
    },
    setLayout(next: OrbLayout) {
      layout = { ...next, cells: Math.min(MAX_CELLS, next.cells) };
      queue();
    },
    /** Cellules au travail (0 = Jarvis). */
    setHot(cells: number[]) {
      heat.fill(0);
      cells.forEach((k) => { heat[k] = 1; });
      queue();
    },
    stats: () => ({
      fps,
      particles: count,
      dpr,
      state: frame.state,
      weights: frame.weights.map((w) => Number(w.toFixed(2))),
      renderer: engine.renderer,
    }),
    dispose() {
      if (disposed) return;
      disposed = true;
      cancelAnimationFrame(request);
      observer.disconnect();
      window.removeEventListener('resize', invalidate);
      canvas.removeEventListener('pointerdown', down);
      canvas.removeEventListener('pointermove', move);
      canvas.removeEventListener('pointerup', up);
      canvas.removeEventListener('pointercancel', up);
      document.removeEventListener('visibilitychange', resetClock);
      reduced.removeEventListener('change', resetClock);
      canvas.removeEventListener('webglcontextlost', onLoss);
      canvas.removeEventListener('webglcontextrestored', onRestore);
      engine.dispose();
    },
  };
}
export type Orb = ReturnType<typeof createOrb>;
