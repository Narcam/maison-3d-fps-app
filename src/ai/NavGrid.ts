// =========================================================================
// NavGrid — 2.5D Navigation Grid with strict playableBounds, pool exclusion,
// closed-door blocking, fast A* pathfinding, and balanced spawn sampling.
// Pure TS module (zero DOM/WebGL/WASM dependencies).
// =========================================================================
import type { PlanItem, PlanMaison, PlanRoom } from '../contracts/planSchema.ts';
import type { DoorStateInfo } from '../world/DoorSystem.ts';
import {
  classifyPlanItemCollider,
  GROUND_SUPPORT_TYPES,
  OPENING_ITEM_TYPES,
  POOL_TYPES,
  type PlayableBounds,
} from '../physics/colliderFilter.ts';

export interface NavPoint3 {
  x: number;
  y: number;
  z: number;
}

export interface NavCell {
  readonly index: number;
  readonly col: number;
  readonly row: number;
  readonly x: number;
  readonly z: number;
  y: number;
  baseWalkable: boolean;
  blocksSight: boolean;
  blocksVision: boolean;
  isInside: boolean;
  doorId: string | null;
  doorBlocked: boolean;
}

export interface NavDoorQuery {
  isBlockingAt(x: number, z: number, margin?: number): boolean;
  getDoorStates(): DoorStateInfo[];
}

export interface NavGridOptions {
  cellSize?: number;
  sampleGroundY?: (x: number, z: number, fallbackY: number) => number | null;
}

export interface SpawnPoint {
  x: number;
  y: number;
  z: number;
  isInside: boolean;
}

export interface SpawnSampleOptions {
  playerPos: { x: number; z: number };
  minPlayerDist?: number;
  minZombieDist?: number;
  preferBalancedInsideOutside?: boolean;
  excludeRoomKeywords?: readonly string[];
  rng?: () => number;
}

export const SALON_EXCLUSION_KEYWORDS = ['salon', 'sejour'] as const;

export function normalizeRoomLabel(label: string): string {
  return label
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase()
    .trim();
}

const DEFAULT_CELL_SIZE = 0.36;
const BOUNDS_MARGIN_M = 0.28;
const POOL_MARGIN_M = 0.30;
const WALL_MARGIN_M = 0.20;
const FURNITURE_MARGIN_M = 0.16;
const MAX_STEP_DELTA_Y = 0.45;
const DOOR_MARGIN_M = 0.20;

const SIGHT_BLOCKING_TYPES = new Set<string>([
  'wall_ext',
  'wall_int',
  'partition_wall',
  'half_wall',
  'accent_wall',
  'window_unit',
  'fenetre_volets',
]);

const VISION_BLOCKING_TYPES = new Set<string>([
  'wall_ext',
  'wall_int',
  'partition_wall',
  'half_wall',
  'accent_wall',
]);

const TRANSPARENT_WINDOW_TYPES = new Set<string>([
  'window_unit',
  'fenetre_volets',
]);

const DIRS: ReadonlyArray<readonly [number, number, number]> = [
  [1, 0, 1],
  [-1, 0, 1],
  [0, 1, 1],
  [0, -1, 1],
  [1, 1, Math.SQRT2],
  [-1, 1, Math.SQRT2],
  [1, -1, Math.SQRT2],
  [-1, -1, Math.SQRT2],
];

function isOutdoorRoom(room: PlanRoom): boolean {
  const label = room.label.toLowerCase();
  return (
    label.includes('terrasse') ||
    label.includes('balcon') ||
    label.includes('jardin') ||
    label.includes('piscine') ||
    label.includes('parking') ||
    label.includes('cour')
  );
}

function pointInRotatedBox(
  px: number,
  pz: number,
  cx: number,
  cz: number,
  hw: number,
  hd: number,
  cosYaw: number,
  sinYaw: number,
  margin: number
): boolean {
  const dx = px - cx;
  const dz = pz - cz;
  const lx = dx * cosYaw - dz * sinYaw;
  const lz = dx * sinYaw + dz * cosYaw;
  return Math.abs(lx) <= hw + margin && Math.abs(lz) <= hd + margin;
}

class MinHeap {
  private readonly nodes: number[] = [];
  private readonly scores: Float64Array;

  constructor(scores: Float64Array) {
    this.scores = scores;
  }

  public get size(): number {
    return this.nodes.length;
  }

  public push(index: number): void {
    this.nodes.push(index);
    this.siftUp(this.nodes.length - 1);
  }

  public pop(): number {
    const top = this.nodes[0];
    const last = this.nodes.pop();
    if (this.nodes.length > 0 && last !== undefined) {
      this.nodes[0] = last;
      this.siftDown(0);
    }
    return top;
  }

  private siftUp(pos: number): void {
    let i = pos;
    while (i > 0) {
      const parent = (i - 1) >> 1;
      if (this.scores[this.nodes[i]] >= this.scores[this.nodes[parent]]) break;
      const tmp = this.nodes[i];
      this.nodes[i] = this.nodes[parent];
      this.nodes[parent] = tmp;
      i = parent;
    }
  }

  private siftDown(pos: number): void {
    let i = pos;
    const len = this.nodes.length;
    while (true) {
      const left = i * 2 + 1;
      const right = left + 1;
      let smallest = i;
      if (left < len && this.scores[this.nodes[left]] < this.scores[this.nodes[smallest]]) {
        smallest = left;
      }
      if (right < len && this.scores[this.nodes[right]] < this.scores[this.nodes[smallest]]) {
        smallest = right;
      }
      if (smallest === i) break;
      const tmp = this.nodes[i];
      this.nodes[i] = this.nodes[smallest];
      this.nodes[smallest] = tmp;
      i = smallest;
    }
  }
}

interface PoolBox {
  x: number;
  z: number;
  hw: number;
  hd: number;
  cosYaw: number;
  sinYaw: number;
}

interface RoomZone {
  id: string;
  labelNormalized: string;
  minX: number;
  maxX: number;
  minZ: number;
  maxZ: number;
}

export class NavGrid {
  public readonly bounds: PlayableBounds;
  public readonly cellSize: number;
  public readonly cols: number;
  public readonly rows: number;
  private readonly originX: number;
  private readonly originZ: number;
  private readonly cells: NavCell[];
  private readonly poolBoxes: PoolBox[] = [];
  private readonly roomZones: RoomZone[] = [];
  private readonly doorQuery: NavDoorQuery;

  constructor(
    plan: PlanMaison,
    playableBounds: PlayableBounds,
    doorQuery: NavDoorQuery,
    options: NavGridOptions = {}
  ) {
    this.bounds = { ...playableBounds };
    this.doorQuery = doorQuery;
    this.cellSize = Math.max(0.25, options.cellSize ?? DEFAULT_CELL_SIZE);

    const innerMinX = this.bounds.minX + BOUNDS_MARGIN_M;
    const innerMaxX = this.bounds.maxX - BOUNDS_MARGIN_M;
    const innerMinZ = this.bounds.minZ + BOUNDS_MARGIN_M;
    const innerMaxZ = this.bounds.maxZ - BOUNDS_MARGIN_M;

    const spanX = Math.max(this.cellSize, innerMaxX - innerMinX);
    const spanZ = Math.max(this.cellSize, innerMaxZ - innerMinZ);
    this.cols = Math.max(1, Math.floor(spanX / this.cellSize));
    this.rows = Math.max(1, Math.floor(spanZ / this.cellSize));
    this.originX = innerMinX + (spanX - this.cols * this.cellSize) * 0.5;
    this.originZ = innerMinZ + (spanZ - this.rows * this.cellSize) * 0.5;

    const ceilingSlabs = plan.structure.slabs.filter((s) => s.group === 'ceiling');
    const floorSlabs = plan.structure.slabs.filter((s) => s.group !== 'ceiling');
    const interiorRooms = plan.rooms.filter((r) => !isOutdoorRoom(r) && r.bounds);

    for (const r of plan.rooms) {
      if (!r.bounds) continue;
      this.roomZones.push({
        id: r.id,
        labelNormalized: normalizeRoomLabel(r.label),
        minX: Math.min(r.bounds.x1, r.bounds.x2),
        maxX: Math.max(r.bounds.x1, r.bounds.x2),
        minZ: Math.min(r.bounds.z1, r.bounds.z2),
        maxZ: Math.max(r.bounds.z1, r.bounds.z2),
      });
    }

    const total = this.cols * this.rows;
    this.cells = new Array<NavCell>(total);

    for (let row = 0; row < this.rows; row++) {
      for (let col = 0; col < this.cols; col++) {
        const index = row * this.cols + col;
        const x = this.originX + (col + 0.5) * this.cellSize;
        const z = this.originZ + (row + 0.5) * this.cellSize;

        // Estimate base ground altitude from floor slabs, then optional PhysicsWorld raycast
        let baseY = plan.structure.ground.y;
        let hasFloorSlab = false;
        for (const slab of floorSlabs) {
          const sx1 = Math.min(slab.x1, slab.x2);
          const sx2 = Math.max(slab.x1, slab.x2);
          const sz1 = Math.min(slab.z1, slab.z2);
          const sz2 = Math.max(slab.z1, slab.z2);
          if (x >= sx1 && x <= sx2 && z >= sz1 && z <= sz2) {
            const topY = Math.max(slab.y1, slab.y2);
            if (!hasFloorSlab || topY > baseY) {
              baseY = topY;
              hasFloorSlab = true;
            }
          }
        }
        const sampledY = options.sampleGroundY ? options.sampleGroundY(x, z, baseY) : null;
        const y = sampledY !== null && Number.isFinite(sampledY) ? sampledY : baseY;

        let isInside = false;
        for (const r of interiorRooms) {
          const b = r.bounds;
          if (!b) continue;
          const x1 = Math.min(b.x1, b.x2);
          const x2 = Math.max(b.x1, b.x2);
          const z1 = Math.min(b.z1, b.z2);
          const z2 = Math.max(b.z1, b.z2);
          if (x >= x1 && x <= x2 && z >= z1 && z <= z2) {
            isInside = true;
            break;
          }
        }
        if (!isInside) {
          for (const cSlab of ceilingSlabs) {
            const x1 = Math.min(cSlab.x1, cSlab.x2);
            const x2 = Math.max(cSlab.x1, cSlab.x2);
            const z1 = Math.min(cSlab.z1, cSlab.z2);
            const z2 = Math.max(cSlab.z1, cSlab.z2);
            if (x >= x1 && x <= x2 && z >= z1 && z <= z2) {
              isInside = true;
              break;
            }
          }
        }

        this.cells[index] = {
          index,
          col,
          row,
          x,
          z,
          y,
          baseWalkable: true,
          blocksSight: false,
          blocksVision: false,
          isInside,
          doorId: null,
          doorBlocked: false,
        };
      }
    }

    // Stamp pool exclusions and static obstacles (walls, fences, furniture)
    for (const item of plan.items) {
      this.stampPlanItem(item);
    }

    // Stamp door passage cells (openable leaves vs fixed glass/grille halves)
    this.stampDoors(doorQuery.getDoorStates());

    // Initial door blocking state
    this.syncDoors();
  }

  private stampPlanItem(item: PlanItem): void {
    const yawRad = ((item.rotY || 0) * Math.PI) / 180;
    const cosYaw = Math.cos(yawRad);
    const sinYaw = Math.sin(yawRad);
    const hw = item.w * 0.5;
    const hd = item.d * 0.5;

    if (POOL_TYPES.has(item.type)) {
      this.poolBoxes.push({ x: item.x, z: item.z, hw, hd, cosYaw, sinYaw });
      this.iterateCellsAround(item.x, item.z, hw, hd, cosYaw, sinYaw, POOL_MARGIN_M, (cell) => {
        if (pointInRotatedBox(cell.x, cell.z, item.x, item.z, hw, hd, cosYaw, sinYaw, POOL_MARGIN_M)) {
          cell.baseWalkable = false;
        }
      });
      return;
    }

    if (OPENING_ITEM_TYPES.has(item.type) || GROUND_SUPPORT_TYPES.has(item.type)) {
      return;
    }

    const cls = classifyPlanItemCollider(item);
    if (cls.kind === 'none' || cls.kind === 'opening_dynamic' || cls.kind === 'trimesh') {
      return;
    }

    // Ignore elevated furniture/objects that do not occupy walking height
    const baseY = Math.max(item.y, item.baseY ?? item.y);
    if (baseY > 1.35) {
      return;
    }

    const isSightBlocker = SIGHT_BLOCKING_TYPES.has(item.type);
    const isWindow = TRANSPARENT_WINDOW_TYPES.has(item.type);
    const isThinFence = cls.kind === 'thin_fence';
    const isVisionBlocker =
      !isWindow &&
      (VISION_BLOCKING_TYPES.has(item.type) || (!isThinFence && item.y + item.h >= 1.35));
    const effHw = isThinFence ? Math.max(hw, cls.minThickness * 0.5) : hw;
    const effHd = isThinFence ? Math.max(hd, cls.minThickness * 0.5) : hd;
    const margin = isSightBlocker || isThinFence ? WALL_MARGIN_M : FURNITURE_MARGIN_M;

    this.iterateCellsAround(item.x, item.z, effHw, effHd, cosYaw, sinYaw, margin, (cell) => {
      if (pointInRotatedBox(cell.x, cell.z, item.x, item.z, effHw, effHd, cosYaw, sinYaw, margin)) {
        cell.baseWalkable = false;
        if (isSightBlocker) {
          cell.blocksSight = true;
        }
        if (isVisionBlocker) {
          cell.blocksVision = true;
        }
      }
    });
  }

  private stampDoors(doors: DoorStateInfo[]): void {
    const passMargin = DOOR_MARGIN_M + this.cellSize * 0.55;
    for (const door of doors) {
      const yawRad = ((door.rotY || 0) * Math.PI) / 180;
      const cosYaw = Math.cos(yawRad);
      const sinYaw = Math.sin(yawRad);
      const hw = door.w * 0.5;
      const hd = Math.max(0.10, door.d * 0.5);

      this.iterateCellsAround(door.x, door.z, hw, hd, cosYaw, sinYaw, passMargin, (cell) => {
        const dx = cell.x - door.x;
        const dz = cell.z - door.z;
        const lx = dx * cosYaw - dz * sinYaw;
        const lz = dx * sinYaw + dz * cosYaw;

        if (Math.abs(lz) > hd + passMargin) return;
        if (Math.abs(lx) > hw - 0.04) return;

        // Openable windows stay non-walkable while allowing sight/combat when open
        if (door.kind === 'window') {
          if (Math.abs(lz) <= hd + DOOR_MARGIN_M) {
            cell.doorId = door.id;
            cell.baseWalkable = false;
            cell.blocksVision = false;
          }
          return;
        }

        // Sliding glass bay: left half is permanently fixed glass
        if (door.kind === 'sliding' && lx <= 0.04) {
          cell.baseWalkable = false;
          cell.blocksSight = true;
          cell.blocksVision = false;
          return;
        }

        // Only cells passing through the doorway frame/leaf are linked to doorId.
        // Clear any blocksSight/blocksVision bleed stamped by adjacent walls' margins.
        if (Math.abs(lz) <= hd + DOOR_MARGIN_M + this.cellSize * 0.35) {
          cell.doorId = door.id;
          cell.baseWalkable = true;
          cell.blocksSight = false;
          cell.blocksVision = false;
        }
      });
    }
  }

  private iterateCellsAround(
    cx: number,
    cz: number,
    hw: number,
    hd: number,
    cosYaw: number,
    sinYaw: number,
    margin: number,
    fn: (cell: NavCell) => void
  ): void {
    const extX = hw * Math.abs(cosYaw) + hd * Math.abs(sinYaw) + margin + this.cellSize;
    const extZ = hw * Math.abs(sinYaw) + hd * Math.abs(cosYaw) + margin + this.cellSize;
    const minCol = Math.max(0, Math.floor((cx - extX - this.originX) / this.cellSize));
    const maxCol = Math.min(this.cols - 1, Math.ceil((cx + extX - this.originX) / this.cellSize));
    const minRow = Math.max(0, Math.floor((cz - extZ - this.originZ) / this.cellSize));
    const maxRow = Math.min(this.rows - 1, Math.ceil((cz + extZ - this.originZ) / this.cellSize));

    for (let row = minRow; row <= maxRow; row++) {
      for (let col = minCol; col <= maxCol; col++) {
        fn(this.cells[row * this.cols + col]);
      }
    }
  }

  public syncDoors(): void {
    const states = this.doorQuery.getDoorStates();
    const stateById = new Map<string, DoorStateInfo>();
    for (const st of states) {
      stateById.set(st.id, st);
    }

    for (let i = 0; i < this.cells.length; i++) {
      const cell = this.cells[i];
      if (cell.doorId === null) {
        cell.doorBlocked = false;
        continue;
      }
      const st = stateById.get(cell.doorId);
      if (st?.kind === 'window') {
        cell.blocksSight = st.isBlocking;
        cell.doorBlocked = false;
        continue;
      }
      const stateBlocked = st?.isBlocking ?? false;
      cell.doorBlocked = stateBlocked || this.doorQuery.isBlockingAt(cell.x, cell.z, DOOR_MARGIN_M);
    }
  }

  public isCellWalkable(cell: NavCell): boolean {
    return cell.baseWalkable && !cell.doorBlocked;
  }

  public getCellAtWorld(x: number, z: number): NavCell | null {
    const col = Math.floor((x - this.originX) / this.cellSize);
    const row = Math.floor((z - this.originZ) / this.cellSize);
    if (col < 0 || col >= this.cols || row < 0 || row >= this.rows) {
      return null;
    }
    return this.cells[row * this.cols + col];
  }

  public isInsidePlayableBounds(x: number, z: number, margin = 0): boolean {
    return (
      x >= this.bounds.minX + margin &&
      x <= this.bounds.maxX - margin &&
      z >= this.bounds.minZ + margin &&
      z <= this.bounds.maxZ - margin
    );
  }

  public isInsidePool(x: number, z: number, margin = 0.05): boolean {
    for (const pool of this.poolBoxes) {
      if (pointInRotatedBox(x, z, pool.x, pool.z, pool.hw, pool.hd, pool.cosYaw, pool.sinYaw, margin)) {
        return true;
      }
    }
    return false;
  }

  public isPointBlocked(x: number, z: number): boolean {
    if (!this.isInsidePlayableBounds(x, z, BOUNDS_MARGIN_M * 0.5)) return true;
    if (this.isInsidePool(x, z, 0.1)) return true;
    const cell = this.getCellAtWorld(x, z);
    if (!cell) return true;
    return !this.isCellWalkable(cell);
  }

  public getGroundYAt(x: number, z: number, fallbackY = 0): number {
    const cell = this.getCellAtWorld(x, z);
    return cell ? cell.y : fallbackY;
  }

  public isBlockedByClosedDoor(x1: number, z1: number, x2: number, z2: number): boolean {
    const dist = Math.hypot(x2 - x1, z2 - z1);
    const steps = Math.max(2, Math.ceil(dist / Math.max(0.12, this.cellSize * 0.45)));
    for (let i = 0; i <= steps; i++) {
      const t = i / steps;
      const sx = x1 + (x2 - x1) * t;
      const sz = z1 + (z2 - z1) * t;
      if (this.doorQuery.isBlockingAt(sx, sz, 0.18)) {
        return true;
      }
      const cell = this.getCellAtWorld(sx, sz);
      if (cell && cell.doorId !== null && cell.doorBlocked) {
        return true;
      }
    }
    return false;
  }

  public hasLineOfSight(x1: number, z1: number, x2: number, z2: number): boolean {
    const dist = Math.hypot(x2 - x1, z2 - z1);
    if (dist < 0.05) return true;
    const steps = Math.max(2, Math.ceil(dist / (this.cellSize * 0.45)));
    for (let i = 1; i < steps; i++) {
      const t = i / steps;
      const sx = x1 + (x2 - x1) * t;
      const sz = z1 + (z2 - z1) * t;
      if (this.doorQuery.isBlockingAt(sx, sz, 0.10)) {
        return false;
      }
      const cell = this.getCellAtWorld(sx, sz);
      if (!cell) return false;
      if (cell.blocksSight || (cell.doorId !== null && cell.doorBlocked)) {
        return false;
      }
    }
    return true;
  }

  private findNearestWalkableCell(x: number, z: number, maxRadiusCells = 4): NavCell | null {
    const direct = this.getCellAtWorld(x, z);
    if (direct && this.isCellWalkable(direct)) {
      return direct;
    }

    const baseCol = Math.max(0, Math.min(this.cols - 1, Math.floor((x - this.originX) / this.cellSize)));
    const baseRow = Math.max(0, Math.min(this.rows - 1, Math.floor((z - this.originZ) / this.cellSize)));

    let best: NavCell | null = null;
    let bestDistSq = Number.POSITIVE_INFINITY;

    for (let r = 1; r <= maxRadiusCells; r++) {
      const minC = Math.max(0, baseCol - r);
      const maxC = Math.min(this.cols - 1, baseCol + r);
      const minR = Math.max(0, baseRow - r);
      const maxR = Math.min(this.rows - 1, baseRow + r);
      for (let row = minR; row <= maxR; row++) {
        for (let col = minC; col <= maxC; col++) {
          if (Math.abs(col - baseCol) !== r && Math.abs(row - baseRow) !== r) continue;
          const cell = this.cells[row * this.cols + col];
          if (!this.isCellWalkable(cell)) continue;
          const dx = cell.x - x;
          const dz = cell.z - z;
          const dSq = dx * dx + dz * dz;
          if (dSq < bestDistSq) {
            // Never snap across a closed door
            if (!this.isBlockedByClosedDoor(x, z, cell.x, cell.z)) {
              bestDistSq = dSq;
              best = cell;
            }
          }
        }
      }
      if (best) return best;
    }
    return null;
  }

  public findPath(from: { x: number; z: number }, to: { x: number; z: number }): NavPoint3[] {
    const start = this.findNearestWalkableCell(from.x, from.z);
    const goal = this.findNearestWalkableCell(to.x, to.z);
    if (!start || !goal) return [];
    if (start.index === goal.index) {
      return [{ x: goal.x, y: goal.y, z: goal.z }];
    }

    const total = this.cells.length;
    const gScore = new Float64Array(total);
    gScore.fill(Number.POSITIVE_INFINITY);
    const fScore = new Float64Array(total);
    fScore.fill(Number.POSITIVE_INFINITY);
    const cameFrom = new Int32Array(total);
    cameFrom.fill(-1);
    const closed = new Uint8Array(total);

    const open = new MinHeap(fScore);
    gScore[start.index] = 0;
    fScore[start.index] = Math.hypot(goal.col - start.col, goal.row - start.row);
    open.push(start.index);

    let found = false;
    while (open.size > 0) {
      const currentIdx = open.pop();
      if (currentIdx === goal.index) {
        found = true;
        break;
      }
      if (closed[currentIdx] === 1) continue;
      closed[currentIdx] = 1;

      const cur = this.cells[currentIdx];
      for (let d = 0; d < DIRS.length; d++) {
        const [dc, dr, stepCost] = DIRS[d];
        const nc = cur.col + dc;
        const nr = cur.row + dr;
        if (nc < 0 || nc >= this.cols || nr < 0 || nr >= this.rows) continue;

        const nextIdx = nr * this.cols + nc;
        if (closed[nextIdx] === 1) continue;
        const next = this.cells[nextIdx];
        if (!this.isCellWalkable(next)) continue;
        if (Math.abs(next.y - cur.y) > MAX_STEP_DELTA_Y) continue;

        // Strictly forbid diagonal corner-cutting through walls or closed doors
        if (dc !== 0 && dr !== 0) {
          const adj1 = this.cells[cur.row * this.cols + nc];
          const adj2 = this.cells[nr * this.cols + cur.col];
          if (!this.isCellWalkable(adj1) || !this.isCellWalkable(adj2)) continue;
        }

        const tentativeG = gScore[currentIdx] + stepCost;
        if (tentativeG < gScore[nextIdx]) {
          cameFrom[nextIdx] = currentIdx;
          gScore[nextIdx] = tentativeG;
          fScore[nextIdx] = tentativeG + Math.hypot(goal.col - nc, goal.row - nr);
          open.push(nextIdx);
        }
      }
    }

    if (!found) return [];

    const reversed: NavPoint3[] = [];
    let cursor = goal.index;
    while (cursor !== -1 && cursor !== start.index) {
      const c = this.cells[cursor];
      reversed.push({ x: c.x, y: c.y, z: c.z });
      cursor = cameFrom[cursor];
    }
    reversed.reverse();
    return reversed;
  }

  public isInsideExcludedRoom(x: number, z: number, keywords: readonly string[]): boolean {
    if (keywords.length === 0 || this.roomZones.length === 0) return false;
    const normalizedKeywords = keywords.map(normalizeRoomLabel).filter((k) => k.length > 0);
    if (normalizedKeywords.length === 0) return false;
    for (const zone of this.roomZones) {
      if (x < zone.minX || x > zone.maxX || z < zone.minZ || z > zone.maxZ) continue;
      if (normalizedKeywords.some((kw) => zone.labelNormalized.includes(kw))) {
        return true;
      }
    }
    return false;
  }

  public sampleSpawnPoints(count: number, options: SpawnSampleOptions): SpawnPoint[] {
    if (count <= 0) return [];
    const rng = options.rng ?? Math.random;
    const minPlayerDist = options.minPlayerDist ?? 5.5;
    const minZombieDist = options.minZombieDist ?? 2.0;
    const balanced = options.preferBalancedInsideOutside ?? true;
    const excludedKeywords = (options.excludeRoomKeywords ?? [])
      .map(normalizeRoomLabel)
      .filter((k) => k.length > 0);

    const shuffle = <T>(arr: T[]): void => {
      for (let i = arr.length - 1; i > 0; i--) {
        const j = Math.floor(rng() * (i + 1));
        const tmp = arr[i];
        arr[i] = arr[j];
        arr[j] = tmp;
      }
    };

    const insidePool: NavCell[] = [];
    const outsidePool: NavCell[] = [];
    const fallbackInside: NavCell[] = [];
    const fallbackOutside: NavCell[] = [];

    for (const cell of this.cells) {
      if (!cell.baseWalkable || cell.doorId !== null) continue;
      if (!this.isInsidePlayableBounds(cell.x, cell.z, BOUNDS_MARGIN_M)) continue;
      if (this.isInsidePool(cell.x, cell.z, POOL_MARGIN_M * 0.5)) continue;
      if (excludedKeywords.length > 0 && this.isInsideExcludedRoom(cell.x, cell.z, excludedKeywords)) {
        continue;
      }

      const distPlayer = Math.hypot(cell.x - options.playerPos.x, cell.z - options.playerPos.z);
      if (distPlayer >= minPlayerDist) {
        if (cell.isInside) insidePool.push(cell);
        else outsidePool.push(cell);
      } else {
        if (cell.isInside) fallbackInside.push(cell);
        else fallbackOutside.push(cell);
      }
    }

    shuffle(insidePool);
    shuffle(outsidePool);

    const chosen: SpawnPoint[] = [];
    const isFarEnough = (cell: NavCell, reqDist: number): boolean => {
      const sq = reqDist * reqDist;
      for (const s of chosen) {
        const dx = cell.x - s.x;
        const dz = cell.z - s.z;
        if (dx * dx + dz * dz < sq) return false;
      }
      return true;
    };

    const takeFrom = (pool: NavCell[], quota: number, reqDist: number): void => {
      let added = 0;
      for (const cell of pool) {
        if (chosen.length >= count || added >= quota) break;
        if (isFarEnough(cell, reqDist)) {
          chosen.push({ x: cell.x, y: cell.y, z: cell.z, isInside: cell.isInside });
          added++;
        }
      }
    };

    const targetInside = balanced ? Math.floor(count / 2) : count;
    const targetOutside = balanced ? count - targetInside : 0;

    if (balanced) {
      takeFrom(insidePool, targetInside, minZombieDist);
      takeFrom(outsidePool, targetOutside, minZombieDist);
    }

    // Fill remainder from whichever zone still has valid candidates
    const combined = [...insidePool, ...outsidePool];
    shuffle(combined);
    takeFrom(combined, count - chosen.length, minZombieDist);

    // Gradual relaxation ONLY if map is too small to fit all spawns at minZombieDist
    if (chosen.length < count) {
      for (const relaxed of [minZombieDist * 0.7, minZombieDist * 0.45, 0.5]) {
        takeFrom(combined, count - chosen.length, relaxed);
        if (chosen.length >= count) break;
      }
    }

    // Final safety fallback if player distance eliminated too many cells on a tiny map
    if (chosen.length < count) {
      const fb = [...fallbackInside, ...fallbackOutside].sort((a, b) => {
        const da = Math.hypot(a.x - options.playerPos.x, a.z - options.playerPos.z);
        const db = Math.hypot(b.x - options.playerPos.x, b.z - options.playerPos.z);
        return db - da;
      });
      takeFrom(fb, count - chosen.length, 0.8);
    }

    return chosen;
  }
}
