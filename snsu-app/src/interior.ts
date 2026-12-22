/**
 * Interior logic for Explore mode (no Three.js here, so it can be unit-tested).
 * Everything is in metres in the scene's x/z plane (plan-up = -z).
 *
 * IMPORTANT: door positions are ILLUSTRATIVE. The photographed plans do not
 * show door openings legibly, so a door is placed where a room meets a
 * corridor (or the nearest neighbour). Furniture is generic.
 */
import { COURT_DECK, FLOOR_H, ORIGIN_PX, PX_TO_M, ROOMS, VOLUMES } from './campusData';
import type { Pt, Room } from './campusData';

export type Side = 'N' | 'S' | 'W' | 'E';

export interface Aabb {
  x0: number;
  z0: number;
  x1: number;
  z1: number;
}

export interface Door {
  roomUid: string;
  side: Side;
  /** start/end of the opening along the wall (x for N/S walls, z for W/E walls), metres */
  a: number;
  b: number;
}

export interface WallSeg extends Aabb {
  y0: number;
  y1: number;
  roomUid: string;
  side: Side | 'rail';
  /** true for the short block above a door opening (not collidable) */
  lintel: boolean;
}

export const DOOR_W = 1.1;
export const DOOR_H = 2.2;
export const PLAN_WALL_H = 2.4;
export const FULL_WALL_H = FLOOR_H - 0.15;
export const WALL_THICK = 0.22;
export const PLAYER_R = 0.32;
export const EYE_H = 1.65;

const TOL_PX = 4;
const MIN_OVERLAP_PX = 10;

export const pxToM = (x: number, y: number): [number, number] => [
  (x - ORIGIN_PX[0]) * PX_TO_M,
  (y - ORIGIN_PX[1]) * PX_TO_M,
];

export function roomRect(r: Room): Aabb {
  const [x0, z0] = pxToM(r.x0, r.y0);
  const [x1, z1] = pxToM(r.x1, r.y1);
  return { x0, z0, x1, z1 };
}

const ov = (a0: number, a1: number, b0: number, b1: number): number => Math.min(a1, b1) - Math.max(a0, b0);

interface Contact {
  side: Side;
  /** overlap interval in px along the wall */
  s: number;
  e: number;
  len: number;
}

function contact(r: Room, o: Room): Contact | null {
  const tries: Contact[] = [];
  const ox = ov(r.x0, r.x1, o.x0, o.x1);
  const oy = ov(r.y0, r.y1, o.y0, o.y1);
  if (Math.abs(o.y1 - r.y0) <= TOL_PX && ox >= MIN_OVERLAP_PX) {
    tries.push({ side: 'N', s: Math.max(r.x0, o.x0), e: Math.min(r.x1, o.x1), len: ox });
  }
  if (Math.abs(o.y0 - r.y1) <= TOL_PX && ox >= MIN_OVERLAP_PX) {
    tries.push({ side: 'S', s: Math.max(r.x0, o.x0), e: Math.min(r.x1, o.x1), len: ox });
  }
  if (Math.abs(o.x1 - r.x0) <= TOL_PX && oy >= MIN_OVERLAP_PX) {
    tries.push({ side: 'W', s: Math.max(r.y0, o.y0), e: Math.min(r.y1, o.y1), len: oy });
  }
  if (Math.abs(o.x0 - r.x1) <= TOL_PX && oy >= MIN_OVERLAP_PX) {
    tries.push({ side: 'E', s: Math.max(r.y0, o.y0), e: Math.min(r.y1, o.y1), len: oy });
  }
  tries.sort((p, q) => q.len - p.len);
  return tries[0] ?? null;
}

function doorFromContact(r: Room, c: Contact): Door {
  const mid = (c.s + c.e) / 2;
  const half = DOOR_W / 2 / PX_TO_M;
  const lo = c.s + half;
  const hi = c.e - half;
  const centre = lo <= hi ? Math.min(Math.max(mid, lo), hi) : mid;
  const horizontal = c.side === 'N' || c.side === 'S';
  const p0 = horizontal ? pxToM(centre - half, 0)[0] : pxToM(0, centre - half)[1];
  const p1 = horizontal ? pxToM(centre + half, 0)[0] : pxToM(0, centre + half)[1];
  return { roomUid: r.uid, side: c.side, a: p0, b: p1 };
}

const isSolidRoom = (r: Room): boolean => r.kind !== 'void' && r.kind !== 'circulation';

/** Doors for every room on a level (a room can have more than one). */
export function computeDoors(level: number): Map<string, Door[]> {
  const rooms = ROOMS.filter((r) => r.level === level);
  const circ = rooms.filter((r) => r.kind === 'circulation');
  const doors = new Map<string, Door[]>();
  const push = (uid: string, d: Door): void => {
    const list = doors.get(uid);
    if (list) list.push(d);
    else doors.set(uid, [d]);
  };
  const opposite: Record<Side, Side> = { N: 'S', S: 'N', W: 'E', E: 'W' };

  rooms.filter(isSolidRoom).forEach((r) => {
    // 1) a corridor that touches the room
    let best: Contact | null = null;
    for (const c of circ) {
      const k = contact(r, c);
      if (k && (best === null || k.len > best.len)) best = k;
    }
    if (best !== null) {
      push(r.uid, doorFromContact(r, best));
      return;
    }
    // 2) a neighbouring room (door in both walls so neither blocks the other)
    let nb: { o: Room; c: Contact } | null = null;
    for (const o of rooms) {
      if (o.uid === r.uid || !isSolidRoom(o)) continue;
      const k = contact(r, o);
      if (k && (nb === null || k.len > nb.c.len)) nb = { o, c: k };
    }
    if (nb !== null) {
      push(r.uid, doorFromContact(r, nb.c));
      push(nb.o.uid, doorFromContact(nb.o, { ...nb.c, side: opposite[nb.c.side] }));
      return;
    }
    // 3) face the nearest corridor (opens onto the unmapped part of the floor)
    const cx = (r.x0 + r.x1) / 2;
    const cy = (r.y0 + r.y1) / 2;
    let tx = cx;
    let ty = cy + 1;
    let bd = Infinity;
    for (const c of circ) {
      const d = Math.hypot((c.x0 + c.x1) / 2 - cx, (c.y0 + c.y1) / 2 - cy);
      if (d < bd) {
        bd = d;
        tx = (c.x0 + c.x1) / 2;
        ty = (c.y0 + c.y1) / 2;
      }
    }
    const dx = tx - cx;
    const dy = ty - cy;
    const side: Side = Math.abs(dx) > Math.abs(dy) ? (dx > 0 ? 'E' : 'W') : dy > 0 ? 'S' : 'N';
    const len = side === 'N' || side === 'S' ? r.x1 - r.x0 : r.y1 - r.y0;
    const start = side === 'N' || side === 'S' ? r.x0 : r.y0;
    push(r.uid, doorFromContact(r, { side, s: start, e: start + len, len }));
  });
  return doors;
}

export interface LevelWalls {
  segs: WallSeg[];
  /** collidable boxes (walls without lintels + railings) */
  solids: Aabb[];
}

/** Wall boxes of every room on a level, with door gaps. */
export function buildWalls(level: number, doors: Map<string, Door[]>, wallH: number): LevelWalls {
  const segs: WallSeg[] = [];
  const solids: Aabb[] = [];
  const t = WALL_THICK;

  const addSeg = (s: WallSeg): void => {
    if (s.x1 - s.x0 < 0.001 || s.z1 - s.z0 < 0.001) return;
    segs.push(s);
    if (!s.lintel) solids.push({ x0: s.x0, z0: s.z0, x1: s.x1, z1: s.z1 });
  };

  ROOMS.filter((r) => r.level === level).forEach((r) => {
    const R = roomRect(r);
    if (r.kind === 'void') {
      const rt = 0.12;
      const rh = 1.1;
      const common = { y0: 0, y1: rh, roomUid: r.uid, side: 'rail' as const, lintel: false };
      addSeg({ ...common, x0: R.x0, z0: R.z0, x1: R.x1, z1: R.z0 + rt });
      addSeg({ ...common, x0: R.x0, z0: R.z1 - rt, x1: R.x1, z1: R.z1 });
      addSeg({ ...common, x0: R.x0, z0: R.z0, x1: R.x0 + rt, z1: R.z1 });
      addSeg({ ...common, x0: R.x1 - rt, z0: R.z0, x1: R.x1, z1: R.z1 });
      return;
    }
    if (r.kind === 'circulation') return;
    const rd = doors.get(r.uid) ?? [];
    const wall = (side: Side, a0: number, a1: number, c0: number, c1: number): void => {
      // a0..a1 runs along the wall, c0..c1 is the thickness band
      const horizontal = side === 'N' || side === 'S';
      const gaps = rd
        .filter((d) => d.side === side)
        .map((d) => ({ a: Math.max(a0, d.a), b: Math.min(a1, d.b) }))
        .filter((g) => g.b > g.a)
        .sort((p, q) => p.a - q.a);
      const emit = (s0: number, s1: number, y0: number, y1: number, lintel: boolean): void => {
        if (s1 - s0 < 0.001) return;
        const base = { y0, y1, roomUid: r.uid, side, lintel };
        if (horizontal) addSeg({ ...base, x0: s0, x1: s1, z0: c0, z1: c1 });
        else addSeg({ ...base, x0: c0, x1: c1, z0: s0, z1: s1 });
      };
      let cur = a0;
      gaps.forEach((g) => {
        emit(cur, g.a, 0, wallH, false);
        if (wallH > DOOR_H) emit(g.a, g.b, DOOR_H, wallH, true);
        cur = g.b;
      });
      emit(cur, a1, 0, wallH, false);
    };
    wall('N', R.x0, R.x1, R.z0, R.z0 + t);
    wall('S', R.x0, R.x1, R.z1 - t, R.z1);
    wall('W', R.z0, R.z1, R.x0, R.x0 + t);
    wall('E', R.z0, R.z1, R.x1 - t, R.x1);
  });
  return { segs, solids };
}

// ------------------------------------------------------------------
// Walkability & movement
// ------------------------------------------------------------------

function inPoly(x: number, z: number, poly: readonly Pt[]): boolean {
  let inside = false;
  for (let i = 0, j = poly.length - 1; i < poly.length; j = i++) {
    const a = poly[i] as Pt;
    const b = poly[j] as Pt;
    const ax = (a[0] - ORIGIN_PX[0]) * PX_TO_M;
    const az = (a[1] - ORIGIN_PX[1]) * PX_TO_M;
    const bx = (b[0] - ORIGIN_PX[0]) * PX_TO_M;
    const bz = (b[1] - ORIGIN_PX[1]) * PX_TO_M;
    if (az > z !== bz > z && x < ((bx - ax) * (z - az)) / (bz - az) + ax) inside = !inside;
  }
  return inside;
}

export function onFloor(level: number, x: number, z: number): boolean {
  if (VOLUMES.some((v) => v.storeys >= level && inPoly(x, z, v.poly))) return true;
  if ((level === 1 || level === 2) && inPoly(x, z, COURT_DECK)) return true;
  return false;
}

export function levelVoids(level: number): Aabb[] {
  return ROOMS.filter((r) => r.level === level && r.kind === 'void').map(roomRect);
}

function circleHitsBox(x: number, z: number, r: number, b: Aabb): boolean {
  const cx = Math.max(b.x0, Math.min(x, b.x1));
  const cz = Math.max(b.z0, Math.min(z, b.z1));
  return (x - cx) * (x - cx) + (z - cz) * (z - cz) < r * r;
}

export function canStand(level: number, x: number, z: number, solids: readonly Aabb[], voids: readonly Aabb[]): boolean {
  const r = PLAYER_R;
  if (
    !onFloor(level, x, z) ||
    !onFloor(level, x + r, z) ||
    !onFloor(level, x - r, z) ||
    !onFloor(level, x, z + r) ||
    !onFloor(level, x, z - r)
  ) {
    return false;
  }
  if (voids.some((v) => x > v.x0 - r && x < v.x1 + r && z > v.z0 - r && z < v.z1 + r)) return false;
  return !solids.some((b) => circleHitsBox(x, z, r, b));
}

/** Axis-separated move so the player slides along walls. */
export function tryMove(
  level: number,
  px: number,
  pz: number,
  dx: number,
  dz: number,
  solids: readonly Aabb[],
  voids: readonly Aabb[],
): [number, number] {
  let x = px;
  let z = pz;
  if (canStand(level, x + dx, z, solids, voids)) x += dx;
  if (canStand(level, x, z + dz, solids, voids)) z += dz;
  return [x, z];
}

export function roomAt(level: number, x: number, z: number): Room | null {
  let found: Room | null = null;
  let foundArea = Infinity;
  for (const r of ROOMS) {
    if (r.level !== level || r.kind === 'void') continue;
    const R = roomRect(r);
    if (x >= R.x0 && x <= R.x1 && z >= R.z0 && z <= R.z1) {
      const area = (R.x1 - R.x0) * (R.z1 - R.z0);
      if (area < foundArea) {
        found = r; // prefer the smallest containing room (corridors are large)
        foundArea = area;
      }
    }
  }
  return found;
}

/** A standing spot inside a room: just inside its door if it has one, else its centre. */
export function spawnFor(level: number, room: Room | null, doors: Map<string, Door[]>, solids: readonly Aabb[]): [number, number, number] {
  const voids = levelVoids(level);
  const candidates: Room[] = [];
  if (room && room.level === level) candidates.push(room);
  ROOMS.filter((r) => r.level === level && r.kind === 'circulation')
    .sort((a, b) => (b.x1 - b.x0) * (b.y1 - b.y0) - (a.x1 - a.x0) * (a.y1 - a.y0))
    .forEach((r) => candidates.push(r));
  ROOMS.filter((r) => r.level === level && isSolidRoom(r)).forEach((r) => candidates.push(r));
  for (const r of candidates) {
    const R = roomRect(r);
    const cx = (R.x0 + R.x1) / 2;
    const cz = (R.z0 + R.z1) / 2;
    const d = (doors.get(r.uid) ?? [])[0];
    // look towards the door's far wall from the room centre
    let yaw = 0;
    if (d) yaw = d.side === 'N' ? Math.PI : d.side === 'S' ? 0 : d.side === 'W' ? -Math.PI / 2 : Math.PI / 2;
    for (const [ox, oz] of [
      [0, 0],
      [1, 0],
      [-1, 0],
      [0, 1],
      [0, -1],
      [2, 2],
      [-2, -2],
    ] as const) {
      if (canStand(level, cx + ox, cz + oz, solids, voids)) return [cx + ox, cz + oz, yaw];
    }
  }
  return [0, 0, 0];
}

// ------------------------------------------------------------------
// Furniture (generic placeholders, NOT taken from the plans)
// ------------------------------------------------------------------

export type FurnKind = 'chair' | 'bench' | 'desk' | 'board' | 'tv' | 'fan' | 'light';

export interface Furn {
  kind: FurnKind;
  x: number;
  z: number;
  /** facing direction (unit, axis-aligned) */
  fx: number;
  fz: number;
  w?: number;
  d?: number;
}

const FRONT: Record<Side, [number, number]> = {
  N: [0, 1], // door in north wall -> front is the south wall, chairs face +z
  S: [0, -1],
  W: [1, 0],
  E: [-1, 0],
};

export function layoutRoom(r: Room, doors: Door[]): Furn[] {
  const R = roomRect(r);
  const items: Furn[] = [];
  const w = R.x1 - R.x0;
  const d = R.z1 - R.z0;
  const cx = (R.x0 + R.x1) / 2;
  const cz = (R.z0 + R.z1) / 2;

  // ceiling lights (all room types except restrooms/stairs)
  if (r.kind !== 'stair') {
    const nx = Math.max(1, Math.floor(w / 3.2));
    const nz = Math.max(1, Math.floor(d / 3.2));
    for (let i = 0; i < nx && items.length < 14; i += 1) {
      for (let j = 0; j < nz && items.length < 14; j += 1) {
        items.push({
          kind: 'light',
          x: R.x0 + ((i + 0.5) * w) / nx,
          z: R.z0 + ((j + 0.5) * d) / nz,
          fx: 1,
          fz: 0,
        });
      }
    }
  }

  const door = doors[0];
  const doorSide: Side = door ? door.side : 'N';
  const [fx, fz] = FRONT[doorSide];
  const alongX = fx !== 0; // front direction runs along x
  const depthLen = alongX ? w : d; // length measured along the front direction
  const latLen = alongX ? d : w;
  const m = 0.7;

  const place = (depth: number, lat: number): [number, number] => {
    // depth: 0 at the back wall (door wall) increasing towards the front
    // lat: 0 at the centre line
    const backX = fx > 0 ? R.x0 : R.x1;
    const backZ = fz > 0 ? R.z0 : R.z1;
    if (alongX) return [backX + fx * depth, cz + lat];
    return [cx + lat, backZ + fz * depth];
  };

  if (r.kind === 'classroom' && w >= 5.5 && d >= 5.5) {
    // board + TV on the front wall
    const [bx, bz] = place(depthLen - WALL_THICK - 0.04, 0);
    items.push({ kind: 'board', x: bx, z: bz, fx, fz, w: Math.min(4.2, latLen * 0.55), d: 0.05 });
    const [tx, tz] = place(depthLen - WALL_THICK - 0.04, Math.min(latLen / 2 - 0.9, 2.8));
    items.push({ kind: 'tv', x: tx, z: tz, fx, fz, w: 1.15, d: 0.06 });
    const [dx, dz] = place(depthLen - 1.5, -latLen * 0.18);
    items.push({ kind: 'desk', x: dx, z: dz, fx, fz, w: 1.3, d: 0.6 });
    // fans
    [0.3, 0.7].forEach((t) => {
      const [fxp, fzp] = place(depthLen * t, 0);
      items.push({ kind: 'fan', x: fxp, z: fzp, fx, fz });
    });
    // chairs
    const frontClear = 2.6;
    const backClear = 1.6;
    const rowStep = 1.2;
    const colStep = 0.95;
    const rows = Math.max(0, Math.floor((depthLen - frontClear - backClear) / rowStep) + 1);
    const cols = Math.max(1, Math.floor((latLen - 2 * m) / colStep));
    let chairs = 0;
    for (let i = 0; i < rows; i += 1) {
      const depth = backClear + i * rowStep;
      for (let j = 0; j < cols; j += 1) {
        const lat = (j - (cols - 1) / 2) * colStep;
        // keep a short aisle open in front of the door
        const doorLat = door ? (alongX ? (door.a + door.b) / 2 - cz : (door.a + door.b) / 2 - cx) : 0;
        if (depth < backClear + rowStep * 1.5 && Math.abs(lat - doorLat) < 0.85) continue;
        if (chairs >= 40) break;
        const [x, z] = place(depth, lat);
        items.push({ kind: 'chair', x, z, fx, fz });
        chairs += 1;
      }
    }
  } else if (r.kind === 'lab' && w >= 5 && d >= 5) {
    const rowStep = 2.3;
    const rows = Math.max(1, Math.floor((depthLen - 3.2) / rowStep));
    for (let i = 0; i < rows; i += 1) {
      const [x, z] = place(1.9 + i * rowStep, 0);
      items.push({ kind: 'bench', x, z, fx, fz, w: Math.min(latLen - 2, 5.5), d: 0.9 });
    }
    const [bx, bz] = place(depthLen - WALL_THICK - 0.04, 0);
    items.push({ kind: 'board', x: bx, z: bz, fx, fz, w: Math.min(3.6, latLen * 0.5), d: 0.05 });
  } else if (r.kind === 'office' && w >= 3.5 && d >= 3.5) {
    const [x, z] = place(depthLen * 0.6, 0);
    items.push({ kind: 'desk', x, z, fx, fz, w: Math.min(1.6, latLen - 1), d: 0.75 });
    const [cxp, czp] = place(depthLen * 0.6 - 0.8, 0);
    items.push({ kind: 'chair', x: cxp, z: czp, fx, fz });
  }
  return items;
}

/** Stair block (decorative, collidable) for a stair room. */
export function stairBlock(r: Room): { box: Aabb; alongX: boolean; steps: number } {
  const R = roomRect(r);
  const w = R.x1 - R.x0;
  const d = R.z1 - R.z0;
  const alongX = w >= d;
  const inset = 0.9;
  if (alongX) {
    return { box: { x0: R.x0 + w * 0.15, x1: R.x1 - w * 0.15, z0: R.z0 + inset, z1: R.z1 - inset }, alongX, steps: 12 };
  }
  return { box: { x0: R.x0 + inset, x1: R.x1 - inset, z0: R.z0 + d * 0.15, z1: R.z1 - d * 0.15 }, alongX, steps: 12 };
}

export const nearStair = (level: number, x: number, z: number, reach = 4): Room | null => {
  let best: Room | null = null;
  let bd = Infinity;
  for (const r of ROOMS) {
    if (r.level !== level || r.kind !== 'stair') continue;
    const R = roomRect(r);
    const dx = Math.max(R.x0 - x, 0, x - R.x1);
    const dz = Math.max(R.z0 - z, 0, z - R.z1);
    const dist = Math.hypot(dx, dz);
    if (dist < bd) {
      bd = dist;
      best = r;
    }
  }
  return bd <= reach ? best : null;
};

/** A spot in the corridor just outside a room's first door, looking away from the room. */
export function spawnOutside(level: number, room: Room, doors: Map<string, Door[]>, solids: readonly Aabb[]): [number, number, number] | null {
  const d = (doors.get(room.uid) ?? [])[0];
  if (!d) return null;
  const R = roomRect(room);
  const mid = (d.a + d.b) / 2;
  const out = 1.1;
  let x = mid;
  let z = mid;
  let yaw = 0;
  if (d.side === 'N') {
    z = R.z0 - out;
    yaw = 0;
  } else if (d.side === 'S') {
    z = R.z1 + out;
    yaw = Math.PI;
  } else if (d.side === 'W') {
    x = R.x0 - out;
    z = mid;
    yaw = Math.PI / 2;
  } else {
    x = R.x1 + out;
    z = mid;
    yaw = -Math.PI / 2;
  }
  if (d.side === 'N' || d.side === 'S') x = mid;
  return canStand(level, x, z, solids, levelVoids(level)) ? [x, z, yaw] : null;
}