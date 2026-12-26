// =========================================================================
// WorldBuilder — Full-wall, ceiling-visible daylight 3D house builder
// Reuses Plan_Maison modules in read-only fashion; openings are delegated
// to DoorSystem so static catalog meshes never duplicate moving doors.
// =========================================================================
import * as THREE from 'three';
import type { PlanItem, PlanMaison } from '../contracts/planSchema.ts';
import { MAT, getMaterial, updateAnimatedMaterials } from './materials.ts';
import { CATALOG } from './catalog.ts';
import { buildHouseStructure, type HouseStructure } from './structure.ts';
import { OPENING_ITEM_TYPES } from '../physics/colliderFilter.ts';

export interface BuiltWorld {
  scene: THREE.Scene;
  structure: HouseStructure;
  itemsRoot: THREE.Group;
  itemGroups: Map<string, THREE.Group>;
  openingItems: PlanItem[];
  lights: {
    hemiLight: THREE.HemisphereLight;
    sunLight: THREE.DirectionalLight;
    interiorFill: THREE.HemisphereLight;
    ambientLight: THREE.AmbientLight;
  };
  applyDayLighting: () => void;
  applyNightLighting: () => void;
  update: (dt: number) => void;
  dispose: () => void;
}

function disposeObjectTree(root: THREE.Object3D): void {
  root.traverse((obj) => {
    if (obj instanceof THREE.Mesh || obj instanceof THREE.LineSegments) {
      obj.geometry.dispose();
    }
  });
}

function buildItemMeshGroup(item: PlanItem): THREE.Group {
  const def = CATALOG[item.type] ?? CATALOG['custom_box'];
  const primaryMat = getMaterial(item.color || def.defaultColor);
  const group = def.buildMesh(item.w, item.h, item.d, primaryMat, MAT, item, true);
  group.name = item.id;
  group.userData['itemId'] = item.id;
  group.userData['itemType'] = item.type;
  group.position.set(item.x, item.y, item.z);
  group.rotation.order = 'YXZ';
  group.rotation.set(0, THREE.MathUtils.degToRad(item.rotY || 0), 0, 'YXZ');
  group.visible = true;
  group.traverse((child) => {
    if (child instanceof THREE.Mesh) {
      child.userData['itemId'] = item.id;
      child.userData['itemType'] = item.type;
      child.castShadow = true;
      child.receiveShadow = true;
    }
  });
  return group;
}

function computePlanCenter(plan: PlanMaison): THREE.Vector3 {
  if (plan.rooms.length === 0) {
    return new THREE.Vector3(plan.structure.ground.centerX, 0, plan.structure.ground.centerZ);
  }
  let sumX = 0;
  let sumZ = 0;
  for (const r of plan.rooms) {
    sumX += r.x;
    sumZ += r.z;
  }
  return new THREE.Vector3(sumX / plan.rooms.length, 0, sumZ / plan.rooms.length);
}

export function buildWorld(scene: THREE.Scene, plan: PlanMaison): BuiltWorld {
  const itemsRoot = new THREE.Group();
  itemsRoot.name = 'world_items_root';
  scene.add(itemsRoot);

  // Daylight sky and subtle atmospheric depth
  const skyColor = new THREE.Color(0xcfe4f7);
  const nightSkyColor = new THREE.Color(0x04060c);
  scene.background = skyColor;
  scene.fog = new THREE.Fog(0xcfe4f7, 45, 110);

  const center = computePlanCenter(plan);

  const hemiLight = new THREE.HemisphereLight(0xf6faff, 0x9aa68f, 0.92);
  hemiLight.position.set(center.x, 22, center.z);
  scene.add(hemiLight);

  const sunLight = new THREE.DirectionalLight(0xfff6e5, 1.38);
  sunLight.position.set(center.x + 16, 26, center.z + 18);
  sunLight.target.position.set(center.x, 0, center.z);
  sunLight.castShadow = true;
  sunLight.shadow.mapSize.width = 2048;
  sunLight.shadow.mapSize.height = 2048;
  sunLight.shadow.camera.near = 2;
  sunLight.shadow.camera.far = 75;
  const shadowExtent = 24;
  sunLight.shadow.camera.left = -shadowExtent;
  sunLight.shadow.camera.right = shadowExtent;
  sunLight.shadow.camera.top = shadowExtent;
  sunLight.shadow.camera.bottom = -shadowExtent;
  sunLight.shadow.bias = -0.0005;
  scene.add(sunLight);
  scene.add(sunLight.target);

  // Soft interior bounce fill so rooms stay legible under visible ceilings
  const interiorFill = new THREE.HemisphereLight(0xfff9f0, 0xd8d0c4, 0.52);
  interiorFill.position.set(center.x, 2.4, center.z);
  scene.add(interiorFill);

  const ambientLight = new THREE.AmbientLight(0xffffff, 0.24);
  scene.add(ambientLight);

  // House shell: force full walls, rear annex, terrace and ceiling visible
  const structure = buildHouseStructure(scene, plan.structure);
  structure.fullOnlyGroup.visible = true;
  structure.fullOnlyRearGroup.visible = true;
  structure.rearHouseGroup.visible = true;
  structure.ceilingGroup.visible = true;
  structure.terraceGardenGroup.visible = true;
  structure.grid50Group.visible = false;

  const itemGroups = new Map<string, THREE.Group>();
  const openingItems: PlanItem[] = [];

  for (const item of plan.items) {
    if (OPENING_ITEM_TYPES.has(item.type)) {
      openingItems.push({ ...item });
      continue;
    }
    const group = buildItemMeshGroup(item);
    itemsRoot.add(group);
    itemGroups.set(item.id, group);
  }

  function applyDayLighting(): void {
    scene.background = skyColor;
    scene.fog = new THREE.Fog(0xcfe4f7, 45, 110);
    scene.environmentIntensity = 0.40;
    hemiLight.intensity = 0.92;
    sunLight.intensity = 1.38;
    sunLight.castShadow = true;
    interiorFill.intensity = 0.52;
    ambientLight.intensity = 0.24;
  }

  function applyNightLighting(): void {
    scene.background = nightSkyColor;
    scene.fog = new THREE.FogExp2(0x04060c, 0.085);
    scene.environmentIntensity = 0.02;
    hemiLight.intensity = 0;
    sunLight.intensity = 0;
    sunLight.castShadow = false;
    interiorFill.intensity = 0;
    ambientLight.intensity = 0.015;
  }

  function dispose(): void {
    disposeObjectTree(itemsRoot);
    disposeObjectTree(structure.staticFloorsGroup);
    disposeObjectTree(structure.fullOnlyGroup);
    disposeObjectTree(structure.fullOnlyRearGroup);
    disposeObjectTree(structure.rearHouseGroup);
    disposeObjectTree(structure.ceilingGroup);
    disposeObjectTree(structure.terraceGardenGroup);
    disposeObjectTree(structure.grid50Group);

    scene.remove(itemsRoot);
    scene.remove(structure.staticFloorsGroup);
    scene.remove(structure.fullOnlyGroup);
    scene.remove(structure.fullOnlyRearGroup);
    scene.remove(structure.rearHouseGroup);
    scene.remove(structure.ceilingGroup);
    scene.remove(structure.terraceGardenGroup);
    scene.remove(structure.grid50Group);
    scene.remove(hemiLight);
    scene.remove(sunLight);
    scene.remove(sunLight.target);
    scene.remove(interiorFill);
    scene.remove(ambientLight);
    itemGroups.clear();
    openingItems.length = 0;
  }

  return {
    scene,
    structure,
    itemsRoot,
    itemGroups,
    openingItems,
    lights: { hemiLight, sunLight, interiorFill, ambientLight },
    applyDayLighting,
    applyNightLighting,
    update: (dt: number) => {
      updateAnimatedMaterials(dt);
    },
    dispose,
  };
}
