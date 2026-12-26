// =========================================================================
// ZombieModel — Lightweight procedural articulated 3D zombie (~1.72 m)
// Readable under the player's flashlight with subtle glowing eyes and
// slight height/skin/clothing variation per instance.
// =========================================================================
import * as THREE from 'three';

export type ZombieAnimState = 'idle' | 'wander' | 'chase' | 'attack' | 'dead';
export type ZombieTier = 'light' | 'heavy';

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
  tier: ZombieTier;
  geometries: THREE.BufferGeometry[];
  materials: THREE.Material[];
  flashMaterials: THREE.MeshStandardMaterial[];
  baseEmissiveColors: number[];
}

const LIGHT_SKIN_COLORS: readonly number[] = [0x6e8562, 0x7b916c, 0x627a5b, 0x859978, 0x5c7258];
const HEAVY_SKIN_COLORS: readonly number[] = [0x51644b, 0x485b46, 0x5c6b4e, 0x465242];
const LIGHT_SHIRT_COLORS: readonly number[] = [0x3b4e63, 0x4c4038, 0x2f4d40, 0x554c3b, 0x424857];
const HEAVY_SHIRT_COLORS: readonly number[] = [0x22262e, 0x361e22, 0x1e2b24, 0x2a232b];
const LIGHT_RAG_COLORS: readonly number[] = [0x69707d, 0x6e594d, 0x496154, 0x706552];
const HEAVY_RAG_COLORS: readonly number[] = [0x472327, 0x373c47, 0x313d34, 0x44322e];
const PANTS_COLORS: readonly number[] = [0x262930, 0x2e2a26, 0x20272d, 0x2c262c];
const LIGHT_EYE_COLORS: readonly number[] = [0xc9ff4d, 0xffe066, 0x9ef01a];
const HEAVY_EYE_COLORS: readonly number[] = [0xff5533, 0xff7b29];

function createPartMesh(
  geom: THREE.BufferGeometry,
  mat: THREE.Material,
  geometries: THREE.BufferGeometry[],
  zombieId: string,
  castShadow = true
): THREE.Mesh {
  geometries.push(geom);
  const mesh = new THREE.Mesh(geom, mat);
  mesh.castShadow = castShadow;
  mesh.receiveShadow = true;
  mesh.userData['zombieId'] = zombieId;
  return mesh;
}

export function createZombieRig(
  variantIndex: number,
  zombieId: string,
  tier: ZombieTier = 'light'
): ZombieRig {
  const geometries: THREE.BufferGeometry[] = [];
  const materials: THREE.Material[] = [];

  const isHeavy = tier === 'heavy';
  const skinPalette = isHeavy ? HEAVY_SKIN_COLORS : LIGHT_SKIN_COLORS;
  const shirtPalette = isHeavy ? HEAVY_SHIRT_COLORS : LIGHT_SHIRT_COLORS;
  const ragPalette = isHeavy ? HEAVY_RAG_COLORS : LIGHT_RAG_COLORS;
  const eyePalette = isHeavy ? HEAVY_EYE_COLORS : LIGHT_EYE_COLORS;

  const skinColor = skinPalette[variantIndex % skinPalette.length];
  const shirtColor = shirtPalette[(variantIndex * 3) % shirtPalette.length];
  const ragColor = ragPalette[(variantIndex * 2) % ragPalette.length];
  const pantsColor = PANTS_COLORS[(variantIndex * 2) % PANTS_COLORS.length];
  const eyeColor = eyePalette[variantIndex % eyePalette.length];

  const skinMat = new THREE.MeshStandardMaterial({
    color: skinColor,
    roughness: isHeavy ? 0.82 : 0.76,
    metalness: 0.04,
  });
  const shirtMat = new THREE.MeshStandardMaterial({
    color: shirtColor,
    roughness: 0.92,
    metalness: 0.03,
  });
  const ragMat = new THREE.MeshStandardMaterial({
    color: ragColor,
    roughness: 0.96,
    metalness: 0.02,
  });
  const pantsMat = new THREE.MeshStandardMaterial({
    color: pantsColor,
    roughness: 0.94,
    metalness: 0.02,
  });
  const darkMat = new THREE.MeshStandardMaterial({
    color: 0x12151a,
    roughness: 0.86,
  });
  const eyeMat = new THREE.MeshBasicMaterial({
    color: eyeColor,
  });
  materials.push(skinMat, shirtMat, ragMat, pantsMat, darkMat, eyeMat);

  const root = new THREE.Group();
  root.name = `zombie_${zombieId}`;
  root.userData['zombieId'] = zombieId;

  const stepOffset = ((variantIndex * 37) % 7) * 0.01;
  const scale = isHeavy ? 1.05 + stepOffset : 0.92 + stepOffset;
  const widthFactor = isHeavy ? 1.16 : 1.0;
  root.scale.setScalar(scale);

  const pelvis = new THREE.Group();
  pelvis.position.y = 0.88;
  root.add(pelvis);

  // Torn torso (slightly hunched forward toward +Z)
  const torso = createPartMesh(
    new THREE.BoxGeometry(0.42 * widthFactor, 0.54, 0.24 * (isHeavy ? 1.12 : 1.0)),
    shirtMat,
    geometries,
    zombieId
  );
  torso.position.set(0, 0.28, 0.02);
  torso.rotation.x = 0.14;
  pelvis.add(torso);

  // Contrasting torn diagonal sash / rag across chest
  const chestRag = createPartMesh(
    new THREE.BoxGeometry(0.36 * widthFactor, 0.11, 0.025),
    ragMat,
    geometries,
    zombieId,
    false
  );
  chestRag.position.set(0.01, 0.31, 0.145 * (isHeavy ? 1.12 : 1.0));
  chestRag.rotation.set(0.14, 0, isHeavy ? -0.45 : 0.42);
  pelvis.add(chestRag);

  // Torn collar trim
  const collar = createPartMesh(
    new THREE.BoxGeometry(0.24 * widthFactor, 0.065, 0.22 * (isHeavy ? 1.08 : 1.0)),
    ragMat,
    geometries,
    zombieId,
    false
  );
  collar.position.set(0, 0.555, 0.04);
  collar.rotation.x = 0.12;
  pelvis.add(collar);

  // Subtle tattered hem strip & dark belt
  const belt = createPartMesh(
    new THREE.BoxGeometry(0.44 * widthFactor, 0.075, 0.26 * (isHeavy ? 1.12 : 1.0)),
    darkMat,
    geometries,
    zombieId
  );
  belt.position.set(0, 0.025, 0.0);
  pelvis.add(belt);

  const hemLeft = createPartMesh(
    new THREE.BoxGeometry(0.16 * widthFactor, 0.10, 0.025),
    ragMat,
    geometries,
    zombieId,
    false
  );
  hemLeft.position.set(-0.11 * widthFactor, -0.025, 0.125 * (isHeavy ? 1.12 : 1.0));
  hemLeft.rotation.z = -0.14;
  pelvis.add(hemLeft);

  const hemRight = createPartMesh(
    new THREE.BoxGeometry(0.14 * widthFactor, 0.08, 0.025),
    shirtMat,
    geometries,
    zombieId,
    false
  );
  hemRight.position.set(0.12 * widthFactor, -0.015, 0.122 * (isHeavy ? 1.12 : 1.0));
  hemRight.rotation.z = 0.18;
  pelvis.add(hemRight);

  // Slightly tilted neck
  const neck = createPartMesh(
    new THREE.BoxGeometry(0.13 * (isHeavy ? 1.15 : 1.0), 0.10, 0.12),
    skinMat,
    geometries,
    zombieId
  );
  neck.position.set(0, 0.57, 0.04);
  neck.rotation.x = 0.18;
  pelvis.add(neck);

  // Head group (expressive silhouette: brow ridge, recessed eye sockets, distinct jaw)
  const head = new THREE.Group();
  head.position.set(0, 0.60, 0.07);
  pelvis.add(head);

  const skull = createPartMesh(
    new THREE.BoxGeometry(0.26, 0.24, 0.25),
    skinMat,
    geometries,
    zombieId
  );
  skull.position.y = 0.155;
  head.add(skull);

  // Prominent brow ridge
  const brow = createPartMesh(
    new THREE.BoxGeometry(0.275, 0.048, 0.07),
    skinMat,
    geometries,
    zombieId
  );
  brow.position.set(0, 0.215, 0.118);
  brow.rotation.x = 0.16;
  head.add(brow);

  // Hollow dark eye sockets behind glowing eyes
  const socketGeom = new THREE.BoxGeometry(0.074, 0.056, 0.018);
  geometries.push(socketGeom);
  const leftSocket = new THREE.Mesh(socketGeom, darkMat);
  leftSocket.position.set(-0.062, 0.165, 0.121);
  leftSocket.castShadow = false;
  leftSocket.userData['zombieId'] = zombieId;
  head.add(leftSocket);

  const rightSocket = new THREE.Mesh(socketGeom, darkMat);
  rightSocket.position.set(0.062, 0.165, 0.121);
  rightSocket.castShadow = false;
  rightSocket.userData['zombieId'] = zombieId;
  head.add(rightSocket);

  // Subtle glowing eyes facing +Z
  const eyeGeom = new THREE.BoxGeometry(isHeavy ? 0.052 : 0.046, isHeavy ? 0.036 : 0.030, 0.016);
  geometries.push(eyeGeom);
  const leftEye = new THREE.Mesh(eyeGeom, eyeMat);
  leftEye.position.set(-0.062, 0.165, 0.132);
  leftEye.castShadow = false;
  leftEye.userData['zombieId'] = zombieId;
  head.add(leftEye);

  const rightEye = new THREE.Mesh(eyeGeom, eyeMat);
  rightEye.position.set(0.062, 0.165, 0.132);
  rightEye.castShadow = false;
  rightEye.userData['zombieId'] = zombieId;
  head.add(rightEye);

  // Distinct lower jaw slightly jutting forward
  const jaw = createPartMesh(
    new THREE.BoxGeometry(0.21, 0.085, 0.21),
    skinMat,
    geometries,
    zombieId
  );
  jaw.position.set(0, 0.042, 0.022);
  jaw.rotation.x = 0.08;
  head.add(jaw);

  // Dark mouth slit
  const mouth = createPartMesh(
    new THREE.BoxGeometry(0.12, 0.038, 0.022),
    darkMat,
    geometries,
    zombieId,
    false
  );
  mouth.position.set(0, 0.082, 0.128);
  head.add(mouth);

  // Arms stretched forward toward +Z with shoulder pads / patches
  const buildArm = (side: -1 | 1): THREE.Group => {
    const pivot = new THREE.Group();
    pivot.position.set(side * (0.27 * widthFactor), 0.48, 0.04);

    const shoulderPad = createPartMesh(
      new THREE.BoxGeometry(0.15 * widthFactor, 0.11, 0.15),
      isHeavy ? ragMat : shirtMat,
      geometries,
      zombieId
    );
    shoulderPad.position.set(0, 0.0, 0);
    pivot.add(shoulderPad);

    const sleeve = createPartMesh(
      new THREE.BoxGeometry(0.125 * widthFactor, 0.25, 0.125),
      shirtMat,
      geometries,
      zombieId
    );
    sleeve.position.y = -0.12;
    pivot.add(sleeve);

    const elbowPatch = createPartMesh(
      new THREE.BoxGeometry(0.13 * widthFactor, 0.06, 0.13),
      ragMat,
      geometries,
      zombieId,
      false
    );
    elbowPatch.position.set(0, -0.22, 0);
    pivot.add(elbowPatch);

    const forearm = createPartMesh(
      new THREE.BoxGeometry(0.102 * widthFactor, 0.34, 0.102),
      skinMat,
      geometries,
      zombieId
    );
    forearm.position.set(0, -0.36, 0.02);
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
    pivot.position.set(side * (0.12 * widthFactor), 0.02, 0);

    const leg = createPartMesh(
      new THREE.BoxGeometry(0.155 * (isHeavy ? 1.10 : 1.0), 0.78, 0.165),
      pantsMat,
      geometries,
      zombieId
    );
    leg.position.y = -0.39;
    pivot.add(leg);

    const shoe = createPartMesh(
      new THREE.BoxGeometry(0.165 * (isHeavy ? 1.08 : 1.0), 0.10, 0.245),
      darkMat,
      geometries,
      zombieId
    );
    shoe.position.set(0, -0.81, 0.04);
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
    tier,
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
