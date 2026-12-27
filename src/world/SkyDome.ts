// =========================================================================
// SkyDome — Lightweight procedural sky sphere + deterministic star field
// Keeps sky/celestial radiance below UnrealBloomPass threshold (0.86) and
// recenters on the camera each frame to prevent far-plane clipping.
// =========================================================================
import * as THREE from 'three';
import type { LightingPresetConfig } from './lightingPresets.ts';

const SKY_RADIUS = 150;
const STAR_RADIUS = 145;
const STAR_COUNT = 700;
const STAR_SEED = 0x51a7b3d1;

const SKY_VERTEX_SHADER = /* glsl */ `
varying vec3 vDir;

void main() {
  vDir = normalize(position);
  gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
}
`;

const SKY_FRAGMENT_SHADER = /* glsl */ `
uniform vec3 uZenithColor;
uniform vec3 uHorizonColor;
uniform vec3 uGroundColor;
uniform vec3 uCloudColor;
uniform float uCloudDensity;
uniform vec3 uCelestialDir;
uniform vec3 uCelestialColor;
uniform vec3 uCelestialHaloColor;
uniform float uCelestialSize;
uniform float uCelestialHaloStrength;

varying vec3 vDir;

float hash21(vec2 p) {
  p = fract(p * vec2(123.34, 456.21));
  p += dot(p, p + 45.32);
  return fract(p.x * p.y);
}

float valueNoise(vec2 p) {
  vec2 i = floor(p);
  vec2 f = fract(p);
  vec2 u = f * f * (3.0 - 2.0 * f);
  float a = hash21(i);
  float b = hash21(i + vec2(1.0, 0.0));
  float c = hash21(i + vec2(0.0, 1.0));
  float d = hash21(i + vec2(1.0, 1.0));
  return mix(mix(a, b, u.x), mix(c, d, u.x), u.y);
}

float fbm(vec2 p) {
  float total = 0.0;
  float amplitude = 0.5;
  for (int i = 0; i < 3; i++) {
    total += valueNoise(p) * amplitude;
    p = p * 2.03 + vec2(17.1, 9.2);
    amplitude *= 0.5;
  }
  return total;
}

void main() {
  vec3 dir = normalize(vDir);
  float elev = clamp(dir.y, -1.0, 1.0);

  // Smooth horizon-to-zenith and horizon-to-ground gradient
  vec3 col;
  if (elev >= 0.0) {
    float t = pow(elev, 0.55);
    col = mix(uHorizonColor, uZenithColor, t);
  } else {
    float t = clamp(-elev * 3.0, 0.0, 1.0);
    col = mix(uHorizonColor, uGroundColor, t);
  }

  // Sun or moon disc + soft halo above the horizon
  float cosAngle = dot(dir, normalize(uCelestialDir));
  float angle = acos(clamp(cosAngle, -1.0, 1.0));
  float horizonMask = smoothstep(-0.04, 0.06, elev);
  float cloudAtten = 1.0 - clamp(uCloudDensity, 0.0, 1.0) * 0.65;

  float disc = 1.0 - smoothstep(uCelestialSize * 0.72, uCelestialSize * 1.15, angle);
  float halo = exp(-angle * 4.5) * uCelestialHaloStrength;

  col += uCelestialHaloColor * halo * horizonMask * cloudAtten;
  col = mix(col, uCelestialColor, disc * horizonMask * (0.35 + 0.65 * cloudAtten));

  // Procedural soft cloud veil above the horizon
  float cloudFactor = 0.0;
  if (elev > 0.01 && uCloudDensity > 0.001) {
    vec2 uv = dir.xz / (elev + 0.28) * 1.85;
    float n = fbm(uv);
    float threshold = mix(0.68, 0.24, clamp(uCloudDensity, 0.0, 1.0));
    float veil = smoothstep(threshold - 0.18, threshold + 0.24, n);
    float fadeHorizon = smoothstep(0.01, 0.18, elev);
    cloudFactor = veil * fadeHorizon * clamp(uCloudDensity, 0.0, 1.0) * 0.82;
    col = mix(col, uCloudColor, cloudFactor);
  }

  // Clamp strictly under UnrealBloomPass threshold (0.86) to prevent whiteout
  col = min(col, vec3(0.80));

  gl_FragColor = vec4(col, 1.0);
  #include <tonemapping_fragment>
  #include <colorspace_fragment>
}
`;

function mulberry32(seed: number): () => number {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

function createStarField(): {
  points: THREE.Points<THREE.BufferGeometry, THREE.PointsMaterial>;
  geometry: THREE.BufferGeometry;
  material: THREE.PointsMaterial;
} {
  const rng = mulberry32(STAR_SEED);
  const positions = new Float32Array(STAR_COUNT * 3);
  const colors = new Float32Array(STAR_COUNT * 3);

  for (let i = 0; i < STAR_COUNT; i++) {
    // Upper hemisphere with elevation >= 0.06 so stars stay above horizon line
    const sinElev = 0.06 + rng() * 0.94;
    const cosElev = Math.sqrt(Math.max(0, 1 - sinElev * sinElev));
    const azimuth = rng() * Math.PI * 2;

    positions[i * 3] = Math.cos(azimuth) * cosElev * STAR_RADIUS;
    positions[i * 3 + 1] = sinElev * STAR_RADIUS;
    positions[i * 3 + 2] = Math.sin(azimuth) * cosElev * STAR_RADIUS;

    // Subtle cool/warm star tint kept <= 0.78 linear so bloom stays crisp
    const brightness = 0.36 + Math.pow(rng(), 2.2) * 0.42;
    const tint = rng();
    const r = tint < 0.2 ? brightness * 0.86 : brightness;
    const g = brightness * 0.94;
    const b = tint > 0.8 ? brightness * 0.88 : brightness;

    colors[i * 3] = Math.min(r, 0.78);
    colors[i * 3 + 1] = Math.min(g, 0.78);
    colors[i * 3 + 2] = Math.min(b, 0.78);
  }

  const geometry = new THREE.BufferGeometry();
  geometry.setAttribute('position', new THREE.BufferAttribute(positions, 3));
  geometry.setAttribute('color', new THREE.BufferAttribute(colors, 3));

  const material = new THREE.PointsMaterial({
    size: 1.4,
    sizeAttenuation: false,
    vertexColors: true,
    transparent: true,
    opacity: 0,
    fog: false,
    depthWrite: false,
    blending: THREE.AdditiveBlending,
  });

  const points = new THREE.Points(geometry, material);
  points.name = 'world_sky_stars';
  points.renderOrder = -1;
  points.frustumCulled = false;
  points.visible = false;

  return { points, geometry, material };
}

interface SkyUniforms {
  [uniform: string]: THREE.IUniform<unknown>;
  uZenithColor: THREE.IUniform<THREE.Color>;
  uHorizonColor: THREE.IUniform<THREE.Color>;
  uGroundColor: THREE.IUniform<THREE.Color>;
  uCloudColor: THREE.IUniform<THREE.Color>;
  uCloudDensity: THREE.IUniform<number>;
  uCelestialDir: THREE.IUniform<THREE.Vector3>;
  uCelestialColor: THREE.IUniform<THREE.Color>;
  uCelestialHaloColor: THREE.IUniform<THREE.Color>;
  uCelestialSize: THREE.IUniform<number>;
  uCelestialHaloStrength: THREE.IUniform<number>;
}

export class SkyDome {
  public readonly group: THREE.Group;

  private readonly domeGeometry: THREE.SphereGeometry;
  private readonly domeMaterial: THREE.ShaderMaterial;
  private readonly domeMesh: THREE.Mesh<THREE.SphereGeometry, THREE.ShaderMaterial>;
  private readonly uniforms: SkyUniforms;

  private readonly starsGeometry: THREE.BufferGeometry;
  private readonly starsMaterial: THREE.PointsMaterial;
  private readonly starsPoints: THREE.Points<THREE.BufferGeometry, THREE.PointsMaterial>;

  public constructor() {
    this.group = new THREE.Group();
    this.group.name = 'world_sky_dome';

    this.uniforms = {
      uZenithColor: { value: new THREE.Color(0x3a78c2) },
      uHorizonColor: { value: new THREE.Color(0xb8d8f0) },
      uGroundColor: { value: new THREE.Color(0x96a89a) },
      uCloudColor: { value: new THREE.Color(0xd8e2ec) },
      uCloudDensity: { value: 0.22 },
      uCelestialDir: { value: new THREE.Vector3(0.45, 0.73, 0.51).normalize() },
      uCelestialColor: { value: new THREE.Color(0xeae2cc) },
      uCelestialHaloColor: { value: new THREE.Color(0xdcd4be) },
      uCelestialSize: { value: 0.036 },
      uCelestialHaloStrength: { value: 0.32 },
    };

    this.domeGeometry = new THREE.SphereGeometry(SKY_RADIUS, 32, 20);
    this.domeMaterial = new THREE.ShaderMaterial({
      vertexShader: SKY_VERTEX_SHADER,
      fragmentShader: SKY_FRAGMENT_SHADER,
      uniforms: this.uniforms,
      side: THREE.BackSide,
      fog: false,
      depthWrite: false,
      toneMapped: true,
    });

    this.domeMesh = new THREE.Mesh(this.domeGeometry, this.domeMaterial);
    this.domeMesh.name = 'world_sky_sphere';
    this.domeMesh.renderOrder = -2;
    this.domeMesh.frustumCulled = false;

    const stars = createStarField();
    this.starsPoints = stars.points;
    this.starsGeometry = stars.geometry;
    this.starsMaterial = stars.material;

    this.group.add(this.domeMesh);
    this.group.add(this.starsPoints);
  }

  public applyPreset(preset: LightingPresetConfig): void {
    const { sky } = preset;
    this.uniforms.uZenithColor.value.setHex(sky.zenithColor);
    this.uniforms.uHorizonColor.value.setHex(sky.horizonColor);
    this.uniforms.uGroundColor.value.setHex(sky.groundColor);
    this.uniforms.uCloudColor.value.setHex(sky.cloudColor);
    this.uniforms.uCloudDensity.value = sky.cloudDensity;

    const [dx, dy, dz] = sky.celestial.direction;
    this.uniforms.uCelestialDir.value.set(dx, dy, dz).normalize();
    this.uniforms.uCelestialColor.value.setHex(sky.celestial.color);
    this.uniforms.uCelestialHaloColor.value.setHex(sky.celestial.haloColor);
    this.uniforms.uCelestialSize.value = sky.celestial.size;
    this.uniforms.uCelestialHaloStrength.value = sky.celestial.haloStrength;

    this.starsMaterial.opacity = sky.starOpacity;
    this.starsPoints.visible = sky.starOpacity > 0.001;
  }

  public setVisible(visible: boolean): void {
    this.group.visible = visible;
  }

  public updatePosition(cameraPos: THREE.Vector3): void {
    this.group.position.copy(cameraPos);
  }

  public dispose(): void {
    this.domeGeometry.dispose();
    this.domeMaterial.dispose();
    this.starsGeometry.dispose();
    this.starsMaterial.dispose();
    this.group.removeFromParent();
  }
}
