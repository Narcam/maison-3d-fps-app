// =========================================================================
// BloodEffect — Pooled acid-green / greenish blood particles & floor puddles
// Stays fast (60+ FPS) with zero per-hit allocations.
// =========================================================================
import * as THREE from 'three';

const PARTICLE_POOL_SIZE = 96;
const PUDDLE_POOL_SIZE = 32;
const GRAVITY_MPS2 = 13.5;

interface BloodParticle {
  mesh: THREE.Mesh;
  active: boolean;
  vx: number;
  vy: number;
  vz: number;
  life: number;
  maxLife: number;
  groundY: number;
}

interface BloodPuddle {
  mesh: THREE.Mesh;
  active: boolean;
  age: number;
}

export class BloodEffect {
  private readonly scene: THREE.Scene;
  private readonly root: THREE.Group;
  private readonly particleGeom: THREE.BoxGeometry;
  private readonly puddleGeom: THREE.CircleGeometry;
  private readonly particleMaterials: THREE.MeshStandardMaterial[];
  private readonly puddleMaterials: THREE.MeshStandardMaterial[];
  private readonly particles: BloodParticle[] = [];
  private readonly puddles: BloodPuddle[] = [];
  private particleCursor = 0;
  private puddleCursor = 0;

  constructor(scene: THREE.Scene) {
    this.scene = scene;
    this.root = new THREE.Group();
    this.root.name = 'blood_effects_root';
    this.scene.add(this.root);

    this.particleGeom = new THREE.BoxGeometry(0.055, 0.055, 0.055);
    this.puddleGeom = new THREE.CircleGeometry(1, 14);
    this.puddleGeom.rotateX(-Math.PI / 2);

    this.particleMaterials = [
      new THREE.MeshStandardMaterial({
        color: 0x52eb34,
        emissive: 0x1e6612,
        emissiveIntensity: 0.45,
        roughness: 0.35,
      }),
      new THREE.MeshStandardMaterial({
        color: 0x7bff47,
        emissive: 0x246e10,
        emissiveIntensity: 0.4,
        roughness: 0.3,
      }),
      new THREE.MeshStandardMaterial({
        color: 0x289926,
        emissive: 0x0f4010,
        emissiveIntensity: 0.35,
        roughness: 0.45,
      }),
    ];

    this.puddleMaterials = [
      new THREE.MeshStandardMaterial({
        color: 0x3bbf2a,
        emissive: 0x144f0f,
        emissiveIntensity: 0.32,
        roughness: 0.22,
        metalness: 0.08,
        transparent: true,
        opacity: 0.86,
        depthWrite: false,
      }),
      new THREE.MeshStandardMaterial({
        color: 0x2b8f22,
        emissive: 0x0e3b0a,
        emissiveIntensity: 0.28,
        roughness: 0.25,
        metalness: 0.08,
        transparent: true,
        opacity: 0.84,
        depthWrite: false,
      }),
    ];

    for (let i = 0; i < PARTICLE_POOL_SIZE; i++) {
      const mat = this.particleMaterials[i % this.particleMaterials.length];
      const mesh = new THREE.Mesh(this.particleGeom, mat);
      mesh.visible = false;
      mesh.castShadow = false;
      mesh.receiveShadow = false;
      this.root.add(mesh);
      this.particles.push({
        mesh,
        active: false,
        vx: 0,
        vy: 0,
        vz: 0,
        life: 0,
        maxLife: 0.5,
        groundY: 0,
      });
    }

    for (let i = 0; i < PUDDLE_POOL_SIZE; i++) {
      const mat = this.puddleMaterials[i % this.puddleMaterials.length];
      const mesh = new THREE.Mesh(this.puddleGeom, mat);
      mesh.visible = false;
      mesh.castShadow = false;
      mesh.receiveShadow = true;
      this.root.add(mesh);
      this.puddles.push({
        mesh,
        active: false,
        age: 0,
      });
    }
  }

  public spawnHitBurst(
    point: { x: number; y: number; z: number },
    groundY: number,
    isFatal = false
  ): void {
    const count = isFatal ? 16 : 9;
    for (let i = 0; i < count; i++) {
      const p = this.particles[this.particleCursor];
      this.particleCursor = (this.particleCursor + 1) % this.particles.length;

      const angle = Math.random() * Math.PI * 2;
      const speed = (isFatal ? 1.8 : 1.3) + Math.random() * (isFatal ? 2.8 : 2.1);
      p.active = true;
      p.vx = Math.cos(angle) * speed;
      p.vy = 1.2 + Math.random() * (isFatal ? 2.6 : 1.9);
      p.vz = Math.sin(angle) * speed;
      p.life = 0;
      p.maxLife = 0.42 + Math.random() * 0.35;
      p.groundY = groundY + 0.025;

      const s = (isFatal ? 0.9 : 0.65) + Math.random() * 0.85;
      p.mesh.scale.setScalar(s);
      p.mesh.position.set(point.x, point.y, point.z);
      p.mesh.visible = true;
    }

    // Spawn floor puddle right under impact / corpse
    const radius = isFatal ? 0.62 + Math.random() * 0.28 : 0.24 + Math.random() * 0.14;
    const jitter = isFatal ? 0.08 : 0.18;
    this.spawnPuddle(
      point.x + (Math.random() - 0.5) * jitter,
      groundY,
      point.z + (Math.random() - 0.5) * jitter,
      radius
    );
  }

  public spawnPuddle(x: number, groundY: number, z: number, radius: number): void {
    const puddle = this.puddles[this.puddleCursor];
    this.puddleCursor = (this.puddleCursor + 1) % this.puddles.length;

    puddle.active = true;
    puddle.age = 0;
    // Slight deterministic offset in Y to avoid z-fighting when puddles overlap
    const yOff = 0.012 + (this.puddleCursor % 5) * 0.0012;
    puddle.mesh.position.set(x, groundY + yOff, z);
    puddle.mesh.rotation.y = Math.random() * Math.PI * 2;
    puddle.mesh.scale.set(radius, 1, radius * (0.78 + Math.random() * 0.36));
    puddle.mesh.visible = true;
  }

  public update(dt: number): void {
    const safeDt = Math.min(Math.max(dt, 0), 0.05);
    if (safeDt <= 0) return;

    for (let i = 0; i < this.particles.length; i++) {
      const p = this.particles[i];
      if (!p.active) continue;

      p.life += safeDt;
      if (p.life >= p.maxLife) {
        p.active = false;
        p.mesh.visible = false;
        continue;
      }

      p.vy -= GRAVITY_MPS2 * safeDt;
      p.mesh.position.x += p.vx * safeDt;
      p.mesh.position.y += p.vy * safeDt;
      p.mesh.position.z += p.vz * safeDt;
      p.mesh.rotation.x += safeDt * 7;
      p.mesh.rotation.z += safeDt * 5;

      if (p.mesh.position.y <= p.groundY) {
        p.mesh.position.y = p.groundY;
        p.vy = -p.vy * 0.12;
        p.vx *= 0.45;
        p.vz *= 0.45;
      }

      const fade = Math.max(0.1, 1 - p.life / p.maxLife);
      p.mesh.scale.setScalar(fade);
    }

    for (let i = 0; i < this.puddles.length; i++) {
      const puddle = this.puddles[i];
      if (puddle.active) {
        puddle.age += safeDt;
      }
    }
  }

  public clear(): void {
    for (const p of this.particles) {
      p.active = false;
      p.mesh.visible = false;
    }
    for (const puddle of this.puddles) {
      puddle.active = false;
      puddle.mesh.visible = false;
    }
    this.particleCursor = 0;
    this.puddleCursor = 0;
  }

  public dispose(): void {
    this.clear();
    this.particleGeom.dispose();
    this.puddleGeom.dispose();
    for (const m of this.particleMaterials) m.dispose();
    for (const m of this.puddleMaterials) m.dispose();
    this.scene.remove(this.root);
  }
}
