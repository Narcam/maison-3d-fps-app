// =========================================================================
// ZombieModel — Lightweight procedural articulated 3D zombie (~1.72 m)
// Readable under the player's flashlight with subtle glowing eyes and
// slight height/skin/clothing variation per instance.
// =========================================================================
import * as THREE from 'three';

export type ZombieAnimState = 'idle' | 'wander' | 'chase' | 'attack' | 'dead';

export interface ZombieRig {
  root: THREE.Group;
  pelvis: THREE.Group;
  torso: THREE.Mesh;
  head: THREE.Group;
  leftArmPivot: THREE.Group;
  rightArmPivot: THREE.Group;
  leftLegPivot: THREE.Group;
  rightLegPivot: THREE.Group;
  animPhase: number;
  scale: number;
  geometries: THREE.BufferGeometry[];
  materials: THREE.Material[];
  flashMaterials: THREE.MeshStandardMaterial[];
  baseEmissiveColors: number[];
}

const SKIN_COLORS: readonly number[] = [0x6e8562, 0x7b916c, 0x627a5b, 0x859978, 0x5c7258];
const SHIRT_COLORS: readonly number[] = [0x3b4252, 0x4c3a3a, 0x2f3f38, 0x4a4438, 0x363b47];
const PANTS_COLORS: readonly number[] = [0x262930, 0x2e2a26, 0x20272d, 0x2c262c];
const EYE_COLORS: readonly number[] = [0xc9ff4d, 0xffe066, 0x9ef01a, 0xffb703];

function createPartMesh(
  geom: THREE.BufferGeometry,
  mat: THREE.Material,
  geometries: THREE.BufferGeometry[],
  castShadow = true
): THREE.Mesh {
  geometries.push(geom);
  const mesh = new THREE.Mesh(geom, mat);
  mesh.castShadow = castShadow;
  mesh.receiveShadow = true;
  return mesh;
}

export function createZombieRig(variantIndex: number, zombieId: string): ZombieRig {
  const geometries: THREE.BufferGeometry[] = [];
  const materials: THREE.Material[] = [];

  const skinColor = SKIN_COLORS[variantIndex % SKIN_COLORS.length];
  const shirtColor = SHIRT_COLORS[(variantIndex * 3) % SHIRT_COLORS.length];
  const pantsColor = PANTS_COLORS[(variantIndex * 2) % PANTS_COLORS.length];
  const eyeColor = EYE_COLORS[variantIndex % EYE_COLORS.length];

  const skinMat = new THREE.MeshStandardMaterial({
    color: skinColor,
    roughness: 0.78,
    metalness: 0.04,
  });
  const shirtMat = new THREE.MeshStandardMaterial({
    color: shirtColor,
    roughness: 0.92,
    metalness: 0.02,
  });
  const pantsMat = new THREE.MeshStandardMaterial({
    color: pantsColor,
    roughness: 0.94,
    metalness: 0.02,
  });
  const darkMat = new THREE.MeshStandardMaterial({
    color: 0x15181d,
    roughness: 0.85,
  });
  const eyeMat = new THREE.MeshBasicMaterial({
    color: eyeColor,
  });
  materials.push(skinMat, shirtMat, pantsMat, darkMat, eyeMat);

  const root = new THREE.Group();
  root.name = `zombie_${zombieId}`;
  root.userData['zombieId'] = zombieId;

  const scale = 0.94 + ((variantIndex * 37) % 13) * 0.01;
  root.scale.setScalar(scale);

  const pelvis = new THREE.Group();
  pelvis.position.y = 0.88;
  root.add(pelvis);

  // Torn torso (slightly hunched forward toward +Z)
  const torso = createPartMesh(new THREE.BoxGeometry(0.42, 0.54, 0.24), shirtMat, geometries);
  torso.position.set(0, 0.28, 0.02);
  torso.rotation.x = 0.14;
  torso.userData['zombieId'] = zombieId;
  pelvis.add(torso);

  // Subtle tattered hem strip
  const hem = createPartMesh(new THREE.BoxGeometry(0.43, 0.08, 0.25), darkMat, geometries);
  hem.position.set(0, 0.02, 0.0);
  hem.userData['zombieId'] = zombieId;
  pelvis.add(hem);

  // Head group
  const head = new THREE.Group();
  head.position.set(0, 0.58, 0.06);
  pelvis.add(head);

  const skull = createPartMesh(new THREE.BoxGeometry(0.26, 0.29, 0.26), skinMat, geometries);
  skull.position.y = 0.14;
  skull.userData['zombieId'] = zombieId;
  head.add(skull);

  // Subtle glowing eyes facing +Z
  const eyeGeom = new THREE.BoxGeometry(0.048, 0.032, 0.02);
  geometries.push(eyeGeom);
  const leftEye = new THREE.Mesh(eyeGeom, eyeMat);
  leftEye.position.set(-0.06, 0.165, 0.132);
  leftEye.castShadow = false;
  head.add(leftEye);

  const rightEye = new THREE.Mesh(eyeGeom, eyeMat);
  rightEye.position.set(0.06, 0.165, 0.132);
  rightEye.castShadow = false;
  head.add(rightEye);

  // Dark mouth slit
  const mouth = createPartMesh(new THREE.BoxGeometry(0.11, 0.036, 0.02), darkMat, geometries, false);
  mouth.position.set(0, 0.075, 0.131);
  head.add(mouth);

  // Arms stretched forward toward +Z
  const buildArm = (side: -1 | 1): THREE.Group => {
    const pivot = new THREE.Group();
    pivot.position.set(side * 0.27, 0.48, 0.04);

    const sleeve = createPartMesh(new THREE.BoxGeometry(0.12, 0.26, 0.12), shirtMat, geometries);
    sleeve.position.y = -0.11;
    sleeve.userData['zombieId'] = zombieId;
    pivot.add(sleeve);

    const forearm = createPartMesh(new THREE.BoxGeometry(0.10, 0.34, 0.10), skinMat, geometries);
    forearm.position.set(0, -0.36, 0.02);
    forearm.userData['zombieId'] = zombieId;
    pivot.add(forearm);

    pivot.rotation.x = -Math.PI * 0.44;
    return pivot;
  };

  const leftArmPivot = buildArm(-1);
  const rightArmPivot = buildArm(1);
  pelvis.add(leftArmPivot);
  pelvis.add(rightArmPivot);

  // Legs
  const buildLeg = (side: -1 | 1): THREE.Group => {
    const pivot = new THREE.Group();
    pivot.position.set(side * 0.12, 0.02, 0);

    const leg = createPartMesh(new THREE.BoxGeometry(0.15, 0.78, 0.16), pantsMat, geometries);
    leg.position.y = -0.39;
    leg.userData['zombieId'] = zombieId;
    pivot.add(leg);

    const shoe = createPartMesh(new THREE.BoxGeometry(0.16, 0.10, 0.24), darkMat, geometries);
    shoe.position.set(0, -0.81, 0.04);
    shoe.userData['zombieId'] = zombieId;
    pivot.add(shoe);

    return pivot;
  };

  const leftLegPivot = buildLeg(-1);
  const rightLegPivot = buildLeg(1);
  pelvis.add(leftLegPivot);
  pelvis.add(rightLegPivot);

  return {
    root,
    pelvis,
    torso,
    head,
    leftArmPivot,
    rightArmPivot,
    leftLegPivot,
    rightLegPivot,
    animPhase: variantIndex * 1.13,
    scale,
    geometries,
    materials,
    flashMaterials: [skinMat, shirtMat],
    baseEmissiveColors: [skinMat.emissive.getHex(), shirtMat.emissive.getHex()],
  };
}

export function setZombieHitFlash(rig: ZombieRig, active: boolean): void {
  for (let i = 0; i < rig.flashMaterials.length; i++) {
    const mat = rig.flashMaterials[i];
    if (active) {
      mat.emissive.setHex(0x3ad62c);
      mat.emissiveIntensity = 0.75;
    } else {
      mat.emissive.setHex(rig.baseEmissiveColors[i] ?? 0x000000);
      mat.emissiveIntensity = 0;
    }
  }
}

export function animateZombieDeath(
  rig: ZombieRig,
  progress: number,
  side: -1 | 1
): void {
  const t = Math.min(1, Math.max(0, progress));
  // Smooth ease-out fall
  const eased = 1 - Math.pow(1 - t, 2.2);
  rig.pelvis.rotation.x = -eased * (Math.PI * 0.48);
  rig.pelvis.rotation.z = eased * side * 0.18;
  rig.pelvis.position.y = THREE.MathUtils.lerp(0.88, 0.16, eased);
  rig.leftArmPivot.rotation.x = THREE.MathUtils.lerp(-Math.PI * 0.4, -0.15, eased);
  rig.leftArmPivot.rotation.z = eased * -0.42;
  rig.rightArmPivot.rotation.x = THREE.MathUtils.lerp(-Math.PI * 0.4, 0.1, eased);
  rig.rightArmPivot.rotation.z = eased * 0.38;
  rig.leftLegPivot.rotation.x = eased * 0.12;
  rig.rightLegPivot.rotation.x = -eased * 0.08;
  rig.head.rotation.x = -eased * 0.22;
  rig.head.rotation.z = eased * side * 0.25;
}

export function animateZombieRig(
  rig: ZombieRig,
  dt: number,
  state: ZombieAnimState,
  speed: number,
  attackTimer: number
): void {
  if (state === 'dead') return;

  const rate = state === 'chase' ? Math.max(3.6, speed * 3.8) : state === 'wander' ? 2.4 : 1.3;
  rig.animPhase += dt * rate;

  if (state === 'attack') {
    const lunge = Math.sin(Math.min(1, attackTimer / 0.4) * Math.PI);
    rig.leftArmPivot.rotation.x = -Math.PI * 0.48 - lunge * 0.65;
    rig.rightArmPivot.rotation.x = -Math.PI * 0.48 - lunge * 0.65;
    rig.torso.rotation.x = 0.18 + lunge * 0.24;
    rig.pelvis.position.y = 0.88 - lunge * 0.04;
    return;
  }

  if (state === 'chase' || state === 'wander') {
    const swingAmp = state === 'chase' ? 0.56 : 0.28;
    const s = Math.sin(rig.animPhase);
    rig.leftLegPivot.rotation.x = s * swingAmp;
    rig.rightLegPivot.rotation.x = -s * swingAmp;
    rig.leftArmPivot.rotation.x = -Math.PI * 0.43 + Math.sin(rig.animPhase + 0.5) * 0.16;
    rig.rightArmPivot.rotation.x = -Math.PI * 0.43 - Math.sin(rig.animPhase + 0.5) * 0.16;
    rig.torso.rotation.x = (state === 'chase' ? 0.22 : 0.12) + Math.abs(s) * 0.06;
    rig.torso.rotation.z = s * 0.07;
    rig.head.rotation.z = -s * 0.08;
    rig.pelvis.position.y = 0.88 + Math.abs(Math.cos(rig.animPhase)) * 0.035;
    return;
  }

  // Idle sway
  const idle = Math.sin(rig.animPhase);
  rig.leftLegPivot.rotation.x = 0;
  rig.rightLegPivot.rotation.x = 0;
  rig.leftArmPivot.rotation.x = -Math.PI * 0.36 + idle * 0.06;
  rig.rightArmPivot.rotation.x = -Math.PI * 0.36 - idle * 0.06;
  rig.torso.rotation.x = 0.12;
  rig.torso.rotation.z = idle * 0.04;
  rig.head.rotation.z = idle * 0.09;
  rig.pelvis.position.y = 0.88 + idle * 0.015;
}

export function disposeZombieRig(rig: ZombieRig): void {
  for (const geom of rig.geometries) {
    geom.dispose();
  }
  rig.geometries.length = 0;
  for (const mat of rig.materials) {
    mat.dispose();
  }
  rig.materials.length = 0;
}
