// =========================================================================
// Flashlight — Discrete handheld 3D flashlight attached to the FPS camera
// Primary SpotLight with real-time 2048x2048 shadows, subtle volumetric
// beam cone, and soft proximity halo (RTX 5060 friendly).
// =========================================================================
import * as THREE from 'three';
import {
  ECO_SHADOW_MAP_SIZE,
  STANDARD_SHADOW_MAP_SIZE,
} from '../engine/graphicsProfile.ts';

const BASE_POS_X = -0.27;
const BASE_POS_Y = -0.21;
const BASE_POS_Z = -0.42;
const BASE_ROT_X = 0.045;
const BASE_ROT_Y = -0.055;

const SPOT_INTENSITY = 14;
const SPOT_DISTANCE = 24;
const SPOT_ANGLE_RAD = THREE.MathUtils.degToRad(30);
const SPOT_PENUMBRA = 0.45;
const SPOT_DECAY = 1.6;

const HALO_INTENSITY = 0.32;
const HALO_DISTANCE = 2.6;
const HALO_DECAY = 2.0;

export class Flashlight {
  private readonly camera: THREE.PerspectiveCamera;
  private readonly modelGroup: THREE.Group;
  private readonly spotLight: THREE.SpotLight;
  private readonly spotTarget: THREE.Object3D;
  private readonly haloLight: THREE.PointLight;
  private readonly beamCone: THREE.Mesh;
  private readonly beamMat: THREE.MeshBasicMaterial;
  private readonly lensMat: THREE.MeshBasicMaterial;
  private readonly bodyMat: THREE.MeshStandardMaterial;
  private readonly accentMat: THREE.MeshStandardMaterial;
  private readonly geometries: THREE.BufferGeometry[] = [];

  private enabled = true;
  private swayPhase = Math.PI;

  constructor(scene: THREE.Scene, camera: THREE.PerspectiveCamera, ecoMode = false) {
    this.camera = camera;
    if (!camera.parent) {
      scene.add(camera);
    }

    this.modelGroup = new THREE.Group();
    this.modelGroup.name = 'player_flashlight_model';
    this.modelGroup.position.set(BASE_POS_X, BASE_POS_Y, BASE_POS_Z);
    this.modelGroup.rotation.set(BASE_ROT_X, BASE_ROT_Y, 0);

    this.bodyMat = new THREE.MeshStandardMaterial({
      color: 0x1e242e,
      roughness: 0.45,
      metalness: 0.72,
    });
    this.accentMat = new THREE.MeshStandardMaterial({
      color: 0x3b4252,
      roughness: 0.32,
      metalness: 0.85,
    });
    this.lensMat = new THREE.MeshBasicMaterial({
      color: 0xfff5d6,
    });

    // Cylindrical handle
    const bodyGeom = new THREE.CylinderGeometry(0.022, 0.020, 0.16, 12);
    bodyGeom.rotateX(Math.PI / 2);
    this.geometries.push(bodyGeom);
    const bodyMesh = new THREE.Mesh(bodyGeom, this.bodyMat);
    bodyMesh.castShadow = false;
    bodyMesh.receiveShadow = false;
    this.modelGroup.add(bodyMesh);

    // Subtle grip ring
    const ringGeom = new THREE.CylinderGeometry(0.025, 0.025, 0.022, 12);
    ringGeom.rotateX(Math.PI / 2);
    this.geometries.push(ringGeom);
    const ringMesh = new THREE.Mesh(ringGeom, this.accentMat);
    ringMesh.position.z = -0.02;
    ringMesh.castShadow = false;
    ringMesh.receiveShadow = false;
    this.modelGroup.add(ringMesh);

    // Flared head
    const headGeom = new THREE.CylinderGeometry(0.036, 0.024, 0.055, 14);
    headGeom.rotateX(Math.PI / 2);
    this.geometries.push(headGeom);
    const headMesh = new THREE.Mesh(headGeom, this.accentMat);
    headMesh.position.z = -0.10;
    headMesh.castShadow = false;
    headMesh.receiveShadow = false;
    this.modelGroup.add(headMesh);

    // Glowing front lens
    const lensGeom = new THREE.CircleGeometry(0.030, 14);
    this.geometries.push(lensGeom);
    const lensMesh = new THREE.Mesh(lensGeom, this.lensMat);
    lensMesh.position.z = -0.129;
    lensMesh.rotation.y = Math.PI;
    lensMesh.castShadow = false;
    lensMesh.receiveShadow = false;
    this.modelGroup.add(lensMesh);

    // Subtle volumetric cone attached to the lens (soft vertex-color falloff)
    const beamLength = 5.2;
    const beamGeom = new THREE.ConeGeometry(1.15, beamLength, 24, 1, true);
    const posAttr = beamGeom.attributes.position;
    const colors = new Float32Array(posAttr.count * 3);
    for (let i = 0; i < posAttr.count; i++) {
      const y = posAttr.getY(i);
      // ConeGeometry apex is at +beamLength/2 (bright), base at -beamLength/2 (fades to 0)
      const t = Math.max(0, Math.min(1, (y + beamLength * 0.5) / beamLength));
      const intensity = t * t;
      colors[i * 3] = intensity;
      colors[i * 3 + 1] = intensity;
      colors[i * 3 + 2] = intensity;
    }
    beamGeom.setAttribute('color', new THREE.BufferAttribute(colors, 3));
    beamGeom.rotateX(-Math.PI / 2);
    this.geometries.push(beamGeom);

    this.beamMat = new THREE.MeshBasicMaterial({
      color: 0xfff3d1,
      transparent: true,
      opacity: 0.045,
      blending: THREE.AdditiveBlending,
      depthWrite: false,
      side: THREE.DoubleSide,
      vertexColors: true,
    });
    this.beamCone = new THREE.Mesh(beamGeom, this.beamMat);
    this.beamCone.position.z = -0.14 - beamLength * 0.5;
    this.beamCone.castShadow = false;
    this.beamCone.receiveShadow = false;
    this.modelGroup.add(this.beamCone);

    this.camera.add(this.modelGroup);

    // Primary SpotLight aligned forward from the player camera
    this.spotLight = new THREE.SpotLight(
      0xfff4d6,
      SPOT_INTENSITY,
      SPOT_DISTANCE,
      SPOT_ANGLE_RAD,
      SPOT_PENUMBRA,
      SPOT_DECAY
    );
    this.spotLight.position.set(-0.22, -0.16, -0.50);
    const shadowSize = ecoMode ? ECO_SHADOW_MAP_SIZE : STANDARD_SHADOW_MAP_SIZE;
    this.spotLight.castShadow = true;
    this.spotLight.shadow.mapSize.width = shadowSize;
    this.spotLight.shadow.mapSize.height = shadowSize;
    this.spotLight.shadow.camera.near = 0.15;
    this.spotLight.shadow.camera.far = 25;
    this.spotLight.shadow.bias = -0.00035;
    this.spotLight.shadow.normalBias = 0.018;
    this.spotLight.shadow.radius = 2;

    this.spotTarget = new THREE.Object3D();
    this.spotTarget.position.set(0, -0.03, -8.0);
    this.camera.add(this.spotTarget);
    this.spotLight.target = this.spotTarget;
    this.camera.add(this.spotLight);

    // Very subtle proximity halo so nearby arms/doorframe stay barely readable
    this.haloLight = new THREE.PointLight(0xbfd4ff, HALO_INTENSITY, HALO_DISTANCE, HALO_DECAY);
    this.haloLight.position.set(0, -0.05, -0.25);
    this.haloLight.castShadow = false;
    this.camera.add(this.haloLight);

    this.setEnabled(true);
  }

  public setEnabled(on: boolean): void {
    this.enabled = on;
    this.spotLight.visible = on;
    this.spotLight.intensity = on ? SPOT_INTENSITY : 0;
    this.haloLight.visible = on;
    this.haloLight.intensity = on ? HALO_INTENSITY : 0;
    this.beamCone.visible = on;
    this.lensMat.color.setHex(on ? 0xfff5d6 : 0x202630);
  }

  public toggle(): boolean {
    this.setEnabled(!this.enabled);
    return this.enabled;
  }

  public isEnabled(): boolean {
    return this.enabled;
  }

  public setEcoMode(ecoMode: boolean): void {
    const targetSize = ecoMode ? ECO_SHADOW_MAP_SIZE : STANDARD_SHADOW_MAP_SIZE;
    if (
      this.spotLight.shadow.mapSize.width === targetSize &&
      this.spotLight.shadow.mapSize.height === targetSize
    ) {
      return;
    }
    this.spotLight.shadow.mapSize.set(targetSize, targetSize);
    if (this.spotLight.shadow.map) {
      this.spotLight.shadow.map.dispose();
      this.spotLight.shadow.map = null;
    }
  }

  public update(dt: number, isMoving: boolean, isSprinting: boolean): void {
    const safeDt = Math.min(Math.max(dt, 0), 0.05);
    if (isMoving) {
      this.swayPhase += safeDt * (isSprinting ? 12.0 : 8.2);
      const ampX = isSprinting ? 0.014 : 0.008;
      const ampY = isSprinting ? 0.018 : 0.010;
      const targetX = BASE_POS_X - Math.cos(this.swayPhase * 0.5) * ampX;
      const targetY = BASE_POS_Y + Math.sin(this.swayPhase) * ampY;
      this.modelGroup.position.x = THREE.MathUtils.lerp(this.modelGroup.position.x, targetX, Math.min(1, safeDt * 12));
      this.modelGroup.position.y = THREE.MathUtils.lerp(this.modelGroup.position.y, targetY, Math.min(1, safeDt * 12));
    } else {
      this.swayPhase += safeDt * 1.4;
      const idleY = BASE_POS_Y + Math.sin(this.swayPhase) * 0.002;
      this.modelGroup.position.x = THREE.MathUtils.lerp(this.modelGroup.position.x, BASE_POS_X, Math.min(1, safeDt * 8));
      this.modelGroup.position.y = THREE.MathUtils.lerp(this.modelGroup.position.y, idleY, Math.min(1, safeDt * 8));
    }
  }

  public dispose(): void {
    this.camera.remove(this.modelGroup);
    this.camera.remove(this.spotLight);
    this.camera.remove(this.spotTarget);
    this.camera.remove(this.haloLight);
    for (const geom of this.geometries) {
      geom.dispose();
    }
    this.geometries.length = 0;
    this.beamMat.dispose();
    this.lensMat.dispose();
    this.bodyMat.dispose();
    this.accentMat.dispose();
    this.spotLight.shadow.map?.dispose();
  }
}
