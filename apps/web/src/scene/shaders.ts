/**
 * Un seul système de particules. Chaque point a une position cible par forme ;
 * un état est un mélange pondéré des cibles, jamais un changement de scène.
 * 0 veille, 1 écoute, 2 réflexion, 3 travail, 4 parole, 5 validation, 6 erreur
 */
export const vertexShader = /* glsl */ `
precision highp float;
attribute vec4 seed;
uniform float uTime, uLevel, uSize, uDpr, uBeams, uExposure;
uniform float uW[7];
uniform float uBins[16];
varying vec3 vColor;
varying float vAlpha;

const float TAU = 6.28318530718;
const vec3 BLUE = vec3(0.10, 0.40, 1.0);
const vec3 CYAN = vec3(0.373, 0.890, 1.0);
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
  vec3 n = position;
  float t = uTime;
  float dust = step(0.965, seed.w);
  vec3 p = vec3(0.0);
  vec3 col = vec3(0.0);
  float alpha = 0.0;

  // Sphère (veille et parole)
  float w0 = uW[0], w4 = uW[4];
  if (w0 + w4 > 0.001) {
    float breathe = 1.0 + 0.028 * sin(t * TAU / 6.0);
    float slow = folds(n, t * 0.28, 3.2);
    float voice = folds(n, t * 1.5, 5.5) * (0.06 + uLevel * 0.55);
    float ridge = smoothstep(0.25, 0.9, abs(slow));
    float ridgeV = smoothstep(0.2, 0.8, abs(voice) * 3.2);
    vec3 idle = n * (breathe + slow * 0.11);
    vec3 talk = n * (1.0 + uLevel * 0.14 + slow * 0.05 + voice);
    float esc = fract(seed.x + t * 0.035);
    idle = mix(idle, n * (1.05 + esc * 0.9) + flow(n * 1.7, t * 0.2) * 0.1 * esc, dust);
    talk = mix(talk, n * (1.05 + esc * 1.1), dust);
    p += idle * w0 + talk * w4;
    col += mix(mix(BLUE, CYAN, ridge * 0.6), WHITE, ridge * ridge * 0.55) * w0 + mix(mix(BLUE, CYAN, seed.y * 0.5), WHITE, ridgeV) * w4;
    alpha += (0.34 + ridge * 0.6) * w0 * mix(1.0, 1.0 - esc, dust) + (0.34 + ridgeV * 0.65) * w4 * mix(1.0, 1.0 - esc, dust);
  }

  // Écoute : noyau cyan et rayons pointillés pilotés par les fréquences du micro
  if (uW[1] > 0.001) {
    vec3 q; vec3 c; float a;
    if (seed.x < 0.38) {
      q = n * (0.36 + 0.05 * folds(n, t * 2.0, 4.0) + uLevel * 0.12);
      c = mix(BLUE, CYAN, seed.y); a = 0.16;
    } else {
      float ray = floor(seed.y * 96.0);
      float ang = ray / 96.0 * TAU;
      int bin = int(mod(ray, 16.0));
      float len = 0.34 + 0.12 * abs(sin(ray * 0.53 + t * 1.7)) + uBins[bin] * 0.8;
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
  if (uW[2] > 0.001) {
    float k = floor(seed.x * 6.0);
    float a = seed.y * TAU + t * (0.5 + 0.09 * k) * (mod(k, 2.0) < 0.5 ? 1.0 : -1.0);
    float r = 0.92 + 0.07 * k / 6.0 + (seed.z - 0.5) * 0.035 + dust * 0.25;
    vec3 q = tilt(vec3(cos(a) * r, sin(a) * r, (seed.w - 0.5) * 0.04), 0.55 + k * 0.52, k * 1.05 + t * 0.12);
    float head = pow(fract(seed.y * 3.0), 6.0);
    p += q * uW[2]; col += mix(BLUE, CYAN, head) * uW[2]; alpha += (0.4 + head * 0.55) * uW[2];
  }

  // Travail : un faisceau par connecteur réellement appelé, extrémités orange
  if (uW[3] > 0.001) {
    float beams = max(uBeams, 1.0);
    float k = floor(seed.x * beams);
    float u = fract(seed.y + t * (0.16 + seed.z * 0.1));
    float ang = k / beams * TAU + 0.6;
    vec3 end = vec3(cos(ang) * 1.55, sin(ang) * 1.05, sin(k * 2.4) * 0.45);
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

  float total = 0.0;
  for (int i = 0; i < 7; i++) total += uW[i];
  p /= max(total, 0.001);
  col /= max(total, 0.001);
  alpha /= max(total, 0.001);
  p += flow(p * 2.4, t * 0.45) * 0.012;

  vec4 mv = modelViewMatrix * vec4(p, 1.0);
  gl_Position = projectionMatrix * mv;
  gl_PointSize = uSize * uDpr * (0.55 + seed.z * 0.9) * (3.6 / -mv.z);
  float depth = smoothstep(-1.4, 1.4, p.z);
  vColor = col;
  vAlpha = alpha * (0.3 + depth * 0.85) * uExposure;
}
`;

export const fragmentShader = /* glsl */ `
precision mediump float;
varying vec3 vColor;
varying float vAlpha;
void main() {
  float d = length(gl_PointCoord - 0.5);
  float a = smoothstep(0.5, 0.05, d);
  if (a < 0.01) discard;
  gl_FragColor = vec4(vColor, a * vAlpha);
}
`;
