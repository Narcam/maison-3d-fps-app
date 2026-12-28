// =========================================================================
// WorldBuilder — Full-wall, ceiling-visible daylight 3D house builder
// Reuses Plan_Maison modules in read-only fashion; openings are delegated
// to DoorSystem so static catalog meshes never duplicate moving doors.
// =========================================================================
import * as THREE from 'three';
import type { PlanItem, PlanMaison } from '../contracts/planSchema.ts';
import {
  MAT,
  getMaterial,
  resetEmissiveMaterials,
  setEmissiveNightFactor,
  updateAnimatedMaterials,
} from './materials.ts';
import { CATALOG } from './catalog.ts';
import { buildHouseStructure, type HouseStructure } from './structure.ts';
import {
  OPENABLE_WINDOW_TYPES,
  OPENING_ITEM_TYPES,
  POOL_TYPES,
} from '../physics/colliderFilter.ts';
import {
  DEFAULT_LIGHTING_PRESET,
  getLightingPresetConfig,
  type LightingPresetId,
} from './lightingPresets.ts';
import { SkyDome } from './SkyDome.ts';
import {
  ECO_LIGHT_UPDATE_MOVE_THRESHOLD_SQ,
  selectActivePointLightIndices,
  type PointLightCandidate,
} from '../engine/graphicsProfile.ts';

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
  applyLightingPreset: (id: LightingPresetId) => void;
  getLightingPreset: () => LightingPresetId;
  setShadowMapSize: (size: number) => void;
  setNightLightBudget: (maxCount: number | null, playerPos?: THREE.Vector3) => void;
  updateNightLightsForPlayer: (playerPos: THREE.Vector3, force?: boolean) => void;
  updateSkyPosition: (cameraPos: THREE.Vector3) => void;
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

interface NightLightEntry {
  light: THREE.PointLight;
  baseIntensity: number;
}

interface LightPoint {
  x: number;
  y: number;
  z: number;
}

const MAX_INTERIOR_NIGHT_LIGHTS = 8;
const MAX_EXTERIOR_NIGHT_LIGHTS = 3;

function isOutdoorRoomLabel(label: string): boolean {
  const lower = label.toLowerCase();
  return (
    lower.includes('terrasse') ||
    lower.includes('balcon') ||
    lower.includes('jardin') ||
    lower.includes('piscine') ||
    lower.includes('parking') ||
    lower.includes('cour') ||
    lower.includes('exterieur') ||
    lower.includes('extérieur')
  );
}

function dedupeByDistance(
  points: readonly LightPoint[],
  minDist: number,
  maxCount: number
): LightPoint[] {
  const minDistSq = minDist * minDist;
  const result: LightPoint[] = [];
  for (const pt of points) {
    if (result.length >= maxCount) break;
    let tooClose = false;
    for (const existing of result) {
      const dx = pt.x - existing.x;
      const dz = pt.z - existing.z;
      if (dx * dx + dz * dz < minDistSq) {
        tooClose = true;
        break;
      }
    }
    if (!tooClose) {
      result.push(pt);
    }
  }
  return result;
}

function subsampleEvenly(points: readonly LightPoint[], maxCount: number): LightPoint[] {
  if (points.length <= maxCount) return points.slice();
  const result: LightPoint[] = [];
  for (let i = 0; i < maxCount; i++) {
    const idx = Math.floor((i * (points.length - 1)) / Math.max(1, maxCount - 1));
    const pt = points[idx];
    if (pt) result.push(pt);
  }
  return result;
}

function buildNightLights(plan: PlanMaison): {
  group: THREE.Group;
  entries: NightLightEntry[];
} {
  const group = new THREE.Group();
  group.name = 'world_night_lights';
  const entries: NightLightEntry[] = [];

  const addPointLight = (
    x: number,
    y: number,
    z: number,
    color: number,
    baseIntensity: number,
    distance: number
  ): void => {
    const light = new THREE.PointLight(color, 0, distance, 2);
    light.castShadow = false;
    light.visible = false;
    light.position.set(x, y, z);
    group.add(light);
    entries.push({ light, baseIntensity });
  };

  // Estimate default ceiling height from ceiling slabs
  const ceilingSlabs = plan.structure.slabs.filter((s) => s.group === 'ceiling');
  const defaultCeilingY =
    ceilingSlabs.length > 0
      ? ceilingSlabs.reduce((sum, s) => sum + s.y1, 0) / ceilingSlabs.length
      : 2.5;

  // a) Interior warm lights (2800K, castShadow = false)
  let interiorPoints: LightPoint[] = [];
  if (plan.structure.pendantLights.length > 0) {
    const raw = plan.structure.pendantLights.map((p) => ({
      x: p.x,
      y: (p.ceilingY ?? defaultCeilingY) - 0.32,
      z: p.z,
    }));
    interiorPoints = subsampleEvenly(raw, MAX_INTERIOR_NIGHT_LIGHTS);
  } else {
    const luminaireCandidates: LightPoint[] = [];
    for (const item of plan.items) {
      if (item.type === 'luminaire_applique_ext') continue;
      const lowerType = item.type.toLowerCase();
      if (
        item.type.startsWith('luminaire_') ||
        lowerType.includes('pendant') ||
        lowerType.includes('plafonnier') ||
        lowerType.includes('lustre') ||
        lowerType.includes('suspension')
      ) {
        luminaireCandidates.push({
          x: item.x,
          y: Math.max(1.85, Math.min(defaultCeilingY - 0.15, item.y + item.h * 0.4)),
          z: item.z,
        });
      }
    }
    if (luminaireCandidates.length > 0) {
      interiorPoints = dedupeByDistance(luminaireCandidates, 1.8, MAX_INTERIOR_NIGHT_LIGHTS);
    } else {
      const roomCandidates = plan.rooms
        .filter((r) => !isOutdoorRoomLabel(r.label))
        .map((r) => ({ x: r.x, y: defaultCeilingY - 0.35, z: r.z }));
      interiorPoints = dedupeByDistance(roomCandidates, 1.6, MAX_INTERIOR_NIGHT_LIGHTS);
    }
  }

  for (const pt of interiorPoints) {
    addPointLight(pt.x, pt.y, pt.z, 0xffcf8c, 2.6, 9.5);
  }

  // b) Exterior / Terrace & Facade soft warm lights (castShadow = false)
  const exteriorCandidates: LightPoint[] = [];
  for (const item of plan.items) {
    if (item.type === 'luminaire_applique_ext') {
      exteriorCandidates.push({
        x: item.x,
        y: Math.max(1.9, item.y + 0.1),
        z: item.z,
      });
    } else if (item.type === 'store_banne') {
      exteriorCandidates.push({
        x: item.x,
        y: Math.max(2.0, item.y - 0.15),
        z: item.z,
      });
    } else if (item.type === 'escalier_terrasse_inverse') {
      exteriorCandidates.push({
        x: item.x,
        y: item.y + item.h * 0.65 + 0.35,
        z: item.z,
      });
    }
  }

  let exteriorPoints: LightPoint[] = [];
  if (exteriorCandidates.length > 0) {
    exteriorPoints = dedupeByDistance(exteriorCandidates, 2.0, MAX_EXTERIOR_NIGHT_LIGHTS);
  } else {
    const terraceSlabs = plan.structure.slabs.filter((s) => s.group === 'terrace');
    if (terraceSlabs.length > 0) {
      let best = terraceSlabs[0]!;
      let bestArea = Math.abs(best.x2 - best.x1) * Math.abs(best.z2 - best.z1);
      for (const s of terraceSlabs) {
        const area = Math.abs(s.x2 - s.x1) * Math.abs(s.z2 - s.z1);
        if (area > bestArea) {
          best = s;
          bestArea = area;
        }
      }
      const minX = Math.min(best.x1, best.x2);
      const maxX = Math.max(best.x1, best.x2);
      const minZ = Math.min(best.z1, best.z2);
      const maxZ = Math.max(best.z1, best.z2);
      const spanX = maxX - minX;
      const spanZ = maxZ - minZ;
      const cx = (minX + maxX) * 0.5;
      const cz = (minZ + maxZ) * 0.5;
      const ly = Math.max(best.y1, best.y2) + 2.15;
      if (Math.max(spanX, spanZ) >= 3.5) {
        if (spanX >= spanZ) {
          exteriorPoints.push(
            { x: minX + spanX * 0.3, y: ly, z: cz },
            { x: minX + spanX * 0.7, y: ly, z: cz }
          );
        } else {
          exteriorPoints.push(
            { x: cx, y: ly, z: minZ + spanZ * 0.3 },
            { x: cx, y: ly, z: minZ + spanZ * 0.7 }
          );
        }
      } else {
        exteriorPoints.push({ x: cx, y: ly, z: cz });
      }
    } else {
      const outdoorRoom = plan.rooms.find((r) => {
        const lower = r.label.toLowerCase();
        return lower.includes('terrasse') || lower.includes('balcon');
      });
      if (outdoorRoom) {
        exteriorPoints.push({
          x: outdoorRoom.x,
          y: outdoorRoom.y + 1.35,
          z: outdoorRoom.z,
        });
      }
    }
  }

  for (const pt of exteriorPoints) {
    addPointLight(pt.x, pt.y, pt.z, 0xffd49b, 1.8, 6.5);
  }

  // c) Pool turquoise accent light (castShadow = false)
  const poolItem = plan.items.find((item) => POOL_TYPES.has(item.type));
  if (poolItem) {
    addPointLight(
      poolItem.x,
      poolItem.y + poolItem.h + 0.25,
      poolItem.z,
      0x38bdf8,
      2.2,
      7.5
    );
  } else {
    const poolSlab = plan.structure.slabs.find((s) => {
      const idLower = (s.id ?? '').toLowerCase();
      return s.material === 'poolWater' || idLower.includes('piscine') || idLower.includes('pool');
    });
    if (poolSlab) {
      addPointLight(
        (poolSlab.x1 + poolSlab.x2) * 0.5,
        Math.max(poolSlab.y1, poolSlab.y2) + 0.25,
        (poolSlab.z1 + poolSlab.z2) * 0.5,
        0x38bdf8,
        2.2,
        7.5
      );
    }
  }

  return { group, entries };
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
  const skyDome = new SkyDome();
  scene.add(skyDome.group);

  let activeLightingPreset: LightingPresetId = DEFAULT_LIGHTING_PRESET;
  const sunDirectionVec = new THREE.Vector3();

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

  const { group: nightLightsGroup, entries: nightLights } = buildNightLights(plan);
  scene.add(nightLightsGroup);

  const nightLightCoords: PointLightCandidate[] = nightLights.map((entry) => ({
    x: entry.light.position.x,
    y: entry.light.position.y,
    z: entry.light.position.z,
  }));
  const nightLightActiveMask: boolean[] = new Array<boolean>(nightLights.length).fill(true);
  let maxNightPointLights: number | null = null;
  let currentNightLightsFactor = 0;
  let lastLightUpdateX = Number.NaN;
  let lastLightUpdateY = Number.NaN;
  let lastLightUpdateZ = Number.NaN;
  const fallbackLightRef = { x: center.x, y: center.y, z: center.z };

  function setShadowMapSize(size: number): void {
    if (sunLight.shadow.mapSize.width === size && sunLight.shadow.mapSize.height === size) {
      return;
    }
    sunLight.shadow.mapSize.width = size;
    sunLight.shadow.mapSize.height = size;
    if (sunLight.shadow.map) {
      sunLight.shadow.map.dispose();
      sunLight.shadow.map = null;
    }
    sunLight.shadow.needsUpdate = true;
  }

  function applyNightLights(factor: number, playerPos?: THREE.Vector3): void {
    const f = Math.min(1, Math.max(0, factor));
    currentNightLightsFactor = f;
    if (f <= 0.001) {
      for (const entry of nightLights) {
        entry.light.intensity = 0;
        entry.light.visible = false;
      }
      return;
    }

    if (maxNightPointLights === null) {
      for (const entry of nightLights) {
        entry.light.intensity = entry.baseIntensity * f;
        entry.light.visible = true;
      }
      return;
    }

    let refX = fallbackLightRef.x;
    let refY = fallbackLightRef.y;
    let refZ = fallbackLightRef.z;
    if (playerPos) {
      refX = playerPos.x;
      refY = playerPos.y;
      refZ = playerPos.z;
      lastLightUpdateX = refX;
      lastLightUpdateY = refY;
      lastLightUpdateZ = refZ;
    } else if (Number.isFinite(lastLightUpdateX)) {
      refX = lastLightUpdateX;
      refY = lastLightUpdateY;
      refZ = lastLightUpdateZ;
    }
    fallbackLightRef.x = refX;
    fallbackLightRef.y = refY;
    fallbackLightRef.z = refZ;

    selectActivePointLightIndices(
      nightLightCoords,
      fallbackLightRef,
      maxNightPointLights,
      nightLightActiveMask
    );

    for (let i = 0; i < nightLights.length; i++) {
      const entry = nightLights[i];
      if (!entry) continue;
      if (nightLightActiveMask[i]) {
        entry.light.intensity = entry.baseIntensity * f;
        entry.light.visible = true;
      } else {
        entry.light.intensity = 0;
        entry.light.visible = false;
      }
    }
  }

  function updateNightLightsForPlayer(playerPos: THREE.Vector3, force = false): void {
    if (maxNightPointLights === null || currentNightLightsFactor <= 0.001) {
      return;
    }
    if (!force && Number.isFinite(lastLightUpdateX)) {
      const dx = playerPos.x - lastLightUpdateX;
      const dy = playerPos.y - lastLightUpdateY;
      const dz = playerPos.z - lastLightUpdateZ;
      if (dx * dx + dy * dy + dz * dz < ECO_LIGHT_UPDATE_MOVE_THRESHOLD_SQ) {
        return;
      }
    }
    applyNightLights(currentNightLightsFactor, playerPos);
  }

  function setNightLightBudget(maxCount: number | null, playerPos?: THREE.Vector3): void {
    maxNightPointLights = maxCount;
    lastLightUpdateX = Number.NaN;
    lastLightUpdateY = Number.NaN;
    lastLightUpdateZ = Number.NaN;
    applyNightLights(currentNightLightsFactor, playerPos);
  }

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
    if (OPENING_ITEM_TYPES.has(item.type) || OPENABLE_WINDOW_TYPES.has(item.type)) {
      openingItems.push({ ...item });
      continue;
    }
    const group = buildItemMeshGroup(item);
    itemsRoot.add(group);
    itemGroups.set(item.id, group);
  }

  function applyLightingPreset(id: LightingPresetId): void {
    activeLightingPreset = id;
    const preset = getLightingPresetConfig(id);

    skyColor.setHex(preset.sky.backgroundColor);
    scene.background = skyColor;
    scene.fog = new THREE.Fog(preset.fog.color, preset.fog.near, preset.fog.far);
    scene.environmentIntensity = preset.environmentIntensity;

    hemiLight.color.setHex(preset.hemiLight.skyColor);
    hemiLight.groundColor.setHex(preset.hemiLight.groundColor);
    hemiLight.intensity = preset.hemiLight.intensity;

    const [dx, dy, dz] = preset.sky.celestial.direction;
    sunDirectionVec.set(dx, dy, dz).normalize().multiplyScalar(preset.sunLight.distance);
    sunLight.color.setHex(preset.sunLight.color);
    sunLight.intensity = preset.sunLight.intensity;
    sunLight.position.set(
      center.x + sunDirectionVec.x,
      sunDirectionVec.y,
      center.z + sunDirectionVec.z
    );
    sunLight.target.position.set(center.x, 0, center.z);
    sunLight.target.updateMatrixWorld();
    sunLight.castShadow = preset.sunLight.castShadow;

    interiorFill.color.setHex(preset.interiorFill.skyColor);
    interiorFill.groundColor.setHex(preset.interiorFill.groundColor);
    interiorFill.intensity = preset.interiorFill.intensity;

    ambientLight.color.setHex(preset.ambientLight.color);
    ambientLight.intensity = preset.ambientLight.intensity;

    skyDome.applyPreset(preset);
    skyDome.setVisible(true);

    applyNightLights(preset.nightLightsFactor);
    setEmissiveNightFactor(preset.nightLightsFactor);
  }

  function getLightingPreset(): LightingPresetId {
    return activeLightingPreset;
  }

  function updateSkyPosition(cameraPos: THREE.Vector3): void {
    skyDome.updatePosition(cameraPos);
  }

  function applyDayLighting(): void {
    applyLightingPreset(activeLightingPreset);
  }

  function applyNightLighting(): void {
    skyDome.setVisible(false);
    scene.background = nightSkyColor;
    scene.fog = new THREE.FogExp2(0x04060c, 0.085);
    scene.environmentIntensity = 0.02;
    hemiLight.intensity = 0;
    sunLight.intensity = 0;
    sunLight.castShadow = false;
    interiorFill.intensity = 0;
    ambientLight.color.setHex(0xffffff);
    ambientLight.intensity = 0.015;
    applyNightLights(0);
    resetEmissiveMaterials();
  }

  applyDayLighting();

  function dispose(): void {
    skyDome.dispose();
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
    for (const entry of nightLights) {
      entry.light.dispose();
    }
    nightLights.length = 0;
    scene.remove(nightLightsGroup);
    resetEmissiveMaterials();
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
    applyLightingPreset,
    getLightingPreset,
    setShadowMapSize,
    setNightLightBudget,
    updateNightLightsForPlayer,
    updateSkyPosition,
    update: (dt: number) => {
      updateAnimatedMaterials(dt);
    },
    dispose,
  };
}
