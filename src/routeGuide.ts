/**
 * Route guide: finds a walkable path from a school gate to a room and draws it
 * as a ribbon with moving arrowheads. Multi-floor routes go through staircases.
 */
import * as THREE from 'three';
import { ANNEX_LOT, FLOOR_H, MAIN_LOT, ORIGIN_PX, PX_TO_M, ROOMS, VOLUMES, WATER_TANKS } from './campusData';
import type { Pt, Room } from './campusData';
import { buildWalls, computeDoors, levelVoids, roomRect, PLAN_WALL_H } from './interior';

type XZ = [number, number];
export interface Leg { level: number; pts: XZ[] }

const CELL = 0.4;
const CLEAR = 0.1; // gap kept between the path and walls

const toM = (p: Pt): XZ => [(p[0] - ORIGIN_PX[0]) * PX_TO_M, (p[1] - ORIGIN_PX[1]) * PX_TO_M];
const floorY = (lv: number): number => (lv - 1) * FLOOR_H + (lv === 1 ? 0.05 : 0);

function inside(x: number, z: number, poly: XZ[]): boolean {
  let hit = false;
  for (let i = 0, j = poly.length - 1; i < poly.length; j = i++) {
    const [ax, az] = poly[i]!;
    const [bx, bz] = poly[j]!;
    if (az > z !== bz > z && x < ((bx - ax) * (z - az)) / (bz - az) + ax) hit = !hit;
  }
  return hit;
}

interface Grid { x0: number; z0: number; w: number; h: number; cost: Float32Array } // cost 0 = blocked

function buildGrid(level: number, dest: Room, extra: XZ[], relaxed = false): Grid {
  const lots = [MAIN_LOT, ANNEX_LOT].map((p) => p.map(toM));
  const vols = VOLUMES.filter((v) => v.storeys >= level).map((v) => v.poly.map(toM));
  const all = [...lots.flat(), ...vols.flat(), ...extra];
  const xs = all.map((p) => p[0]);
  const zs = all.map((p) => p[1]);
  const x0 = Math.min(...xs) - 6;
  const z0 = Math.min(...zs) - 6;
  const w = Math.ceil((Math.max(...xs) + 6 - x0) / CELL);
  const h = Math.ceil((Math.max(...zs) + 6 - z0) / CELL);
  const cost = new Float32Array(w * h);

  const paint = (ax: number, az: number, bx: number, bz: number, fn: (i: number, x: number, z: number) => void): void => {
    for (let r = Math.max(0, Math.floor((az - z0) / CELL)); r <= Math.min(h - 1, Math.floor((bz - z0) / CELL)); r++) {
      for (let c = Math.max(0, Math.floor((ax - x0) / CELL)); c <= Math.min(w - 1, Math.floor((bx - x0) / CELL)); c++) {
        fn(r * w + c, x0 + (c + 0.5) * CELL, z0 + (r + 0.5) * CELL);
      }
    }
  };
  const paintPoly = (poly: XZ[], value: number): void => {
    const px = poly.map((p) => p[0]);
    const pz = poly.map((p) => p[1]);
    paint(Math.min(...px), Math.min(...pz), Math.max(...px), Math.max(...pz), (i, x, z) => {
      if (inside(x, z, poly)) cost[i] = value;
    });
  };

  // Ground floor: open ground is walkable (lots preferred). Upper floors: only inside buildings.
  if (level === 1) {
    cost.fill(3);
    lots.forEach((p) => paintPoly(p, 1));
  }
  // Unmapped space inside a building is allowed but discouraged.
  vols.forEach((p) => paintPoly(p, level === 1 ? 6 : 3));
  if (level === 1) WATER_TANKS.forEach((p) => paintPoly(p.map(toM), 0));

  // Corridors and halls are preferred; other rooms are not used as shortcuts.
  ROOMS.filter((r) => r.level === level && r.kind !== 'void').forEach((r) => {
    const R = roomRect(r);
    const open = r.uid === dest.uid || r.kind === 'circulation' || r.kind === 'hall' || r.kind === 'stair';
    paint(R.x0, R.z0, R.x1, R.z1, (i) => { cost[i] = open ? 1 : 12; });
  });

  const walls = buildWalls(level, computeDoors(level), PLAN_WALL_H).solids;
  [...walls, ...levelVoids(level)].forEach((s) => {
    paint(s.x0 - CLEAR, s.z0 - CLEAR, s.x1 + CLEAR, s.z1 + CLEAR, (i, x, z) => {
      if (x > s.x0 - CLEAR && x < s.x1 + CLEAR && z > s.z0 - CLEAR && z < s.z1 + CLEAR) cost[i] = 0;
    });
  });
  if (level === 1) {
    // Outer walls: avoid walking through a building's side...
    vols.forEach((poly) => poly.forEach(([ax, az], k) => {
      const [bx, bz] = poly[(k + 1) % poly.length]!;
      const n = Math.ceil(Math.hypot(bx - ax, bz - az) / (CELL / 2));
      for (let t = 0; t <= n; t++) {
        const x = ax + ((bx - ax) * t) / n;
        const z = az + ((bz - az) * t) / n;
        paint(x, z, x, z, (i) => { if (cost[i]) cost[i] = Math.max(cost[i]!, 40); });
      }
    }));
    // ...and use the front entrance: open the lobby's street side (its south wall).
    ROOMS.filter((r) => r.level === 1 && r.name === 'Lobby').forEach((r) => {
      const R = roomRect(r);
      const front = Math.max(R.z1, toM([0, 1092])[1]);
      paint(R.x0 + 0.6, R.z1 - 0.9, R.x1 - 0.6, front + 0.6, (i) => { cost[i] = 1; });
    });
  }

  // Fallback: walls become very expensive instead of impassable, so a path always exists.
  if (relaxed) cost.forEach((v, i) => { if (!v) cost[i] = 60; });
  return { x0, z0, w, h, cost };
}

/** Dijkstra from one start to several goals. Returns a path and its cost per goal (null if unreachable). */
function search(g: Grid, start: XZ, goals: XZ[]): Array<{ pts: XZ[]; cost: number } | null> {
  const { w, h, cost } = g;
  const cell = (p: XZ): number => {
    const c = Math.min(w - 1, Math.max(0, Math.floor((p[0] - g.x0) / CELL)));
    const r = Math.min(h - 1, Math.max(0, Math.floor((p[1] - g.z0) / CELL)));
    return r * w + c;
  };
  const s = cell(start);
  const targets = goals.map(cell);
  const left = new Set(targets);
  const dist = new Float64Array(w * h).fill(Infinity);
  const prev = new Int32Array(w * h).fill(-1);
  const heap: Array<[number, number]> = [[0, s]];
  dist[s] = 0;

  const push = (item: [number, number]): void => {
    let i = heap.push(item) - 1;
    while (i > 0) {
      const p = (i - 1) >> 1;
      if (heap[p]![0] <= item[0]) break;
      heap[i] = heap[p]!;
      i = p;
    }
    heap[i] = item;
  };
  const pop = (): [number, number] => {
    const top = heap[0]!;
    const last = heap.pop()!;
    if (heap.length) {
      let i = 0;
      for (;;) {
        let k = 2 * i + 1;
        if (k >= heap.length) break;
        if (k + 1 < heap.length && heap[k + 1]![0] < heap[k]![0]) k++;
        if (heap[k]![0] >= last[0]) break;
        heap[i] = heap[k]!;
        i = k;
      }
      heap[i] = last;
    }
    return top;
  };

  while (heap.length && left.size) {
    const [d, i] = pop();
    if (d > dist[i]!) continue;
    left.delete(i);
    const c = i % w;
    const r = (i - c) / w;
    for (let dr = -1; dr <= 1; dr++) {
      for (let dc = -1; dc <= 1; dc++) {
        const nc = c + dc;
        const nr = r + dr;
        if ((!dr && !dc) || nc < 0 || nr < 0 || nc >= w || nr >= h) continue;
        const n = nr * w + nc;
        if (!cost[n]) continue;
        if (dr && dc && (!cost[r * w + nc] || !cost[nr * w + c])) continue; // no corner cutting
        const nd = d + (dr && dc ? Math.SQRT2 : 1) * cost[n]!;
        if (nd < dist[n]!) {
          dist[n] = nd;
          prev[n] = i;
          push([nd, n]);
        }
      }
    }
  }

  return targets.map((t) => {
    if (dist[t] === Infinity) return null;
    const cells: number[] = [];
    for (let i = t; i !== -1; i = prev[i]!) cells.push(i);
    cells.reverse();
    const at = (i: number): XZ => [g.x0 + ((i % w) + 0.5) * CELL, g.z0 + (Math.floor(i / w) + 0.5) * CELL];
    // keep only the turning points
    const pts = cells.filter((v, k) => k === 0 || k === cells.length - 1 || v - cells[k - 1]! !== cells[k + 1]! - v).map(at);
    return { pts, cost: dist[t]! };
  });
}

const centre = (r: Room): XZ => {
  const R = roomRect(r);
  return [(R.x0 + R.x1) / 2, (R.z0 + R.z1) / 2];
};

/**
 * Route from a gate to the room, one leg per floor. Always returns something to draw;
 * `note` is set when part of the guidance is approximate.
 */
export function computeRoute(gate: Pt, room: Room): { legs: Leg[]; note?: string } {
  const strict = findRoute(gate, room, false);
  if (strict) return { legs: strict };
  const goal = centre(room);
  if (room.level === 1) {
    const legs = findRoute(gate, room, true) ?? [{ level: 1, pts: [toM(gate), goal] }];
    return { legs, note: 'The way into this room is approximate on the plan.' };
  }
  // No mapped staircase reaches this room: walk to the spot below it, then point up.
  const below: Room = { ...room, level: 1 };
  const ground = findRoute(gate, below, false) ?? findRoute(gate, below, true) ?? [{ level: 1, pts: [toM(gate), goal] }];
  return {
    legs: [...ground, { level: room.level, pts: [goal, goal] }],
    note: `No staircase is mapped for this part of the building. Follow the arrow, then go up to floor ${room.level}.`,
  };
}

function findRoute(gate: Pt, room: Room, relaxed: boolean): Leg[] | null {
  const start = toM(gate);
  const goal = centre(room);
  if (room.level === 1) {
    const p = search(buildGrid(1, room, [start], relaxed), start, [goal])[0];
    return p ? [{ level: 1, pts: p.pts }] : null;
  }

  // Candidate staircases: follow each ground-floor stair upwards.
  const stairs = (lv: number): Room[] => ROOMS.filter((r) => r.level === lv && r.kind === 'stair');
  const chains: Room[][] = [];
  stairs(1).forEach((first) => {
    const chain = [first];
    for (let lv = 2; lv <= room.level; lv++) {
      const [px, pz] = centre(chain[chain.length - 1]!);
      const d = (r: Room): number => Math.hypot(centre(r)[0] - px, centre(r)[1] - pz);
      const next = stairs(lv).sort((a, b) => d(a) - d(b))[0];
      if (!next || (!relaxed && d(next) > 8)) return; // this staircase does not reach the floor
      chain.push(next);
    }
    chains.push(chain);
  });
  if (!chains.length) return null;

  const ground = search(buildGrid(1, room, [start], relaxed), start, chains.map((c) => centre(c[0]!)));
  const top = buildGrid(room.level, room, [], relaxed);
  let best: { legs: Leg[]; cost: number } | null = null;
  chains.forEach((chain, i) => {
    const a = ground[i];
    const from = centre(chain[chain.length - 1]!);
    const b = search(top, from, [goal])[0];
    if (!a || !b || (best && a.cost + b.cost >= best.cost)) return;
    best = { cost: a.cost + b.cost, legs: [{ level: 1, pts: a.pts }, { level: room.level, pts: b.pts }] };
  });
  return (best as { legs: Leg[] } | null)?.legs ?? null;
}

// --------------------------------------------------------------------

const COLOR = 0xff3b30;
const GAP = 4; // metres between moving arrowheads

export class RouteGuide {
  readonly group = new THREE.Group();
  readonly box = new THREE.Box3();
  private legs: Leg[] = [];
  private movers: Array<{ mesh: THREE.Mesh; path: THREE.Vector3[]; len: number; offset: number }> = [];
  private pin: THREE.Mesh | null = null;
  private view = '';
  private readonly still = window.matchMedia('(prefers-reduced-motion: reduce)').matches;

  set(legs: Leg[] | null): void {
    this.legs = legs ?? [];
    this.view = '';
    this.box.makeEmpty();
    this.legs.forEach((l) => l.pts.forEach(([x, z]) => this.box.expandByPoint(new THREE.Vector3(x, floorY(l.level), z))));
    if (!this.legs.length) this.clearMeshes();
  }

  /** level: floor shown (null = campus view). In explore mode only that floor's leg is drawn. */
  show(level: number | null, exploring: boolean): void {
    const view = `${level}-${exploring}`;
    if (view === this.view) return;
    this.view = view;
    this.clearMeshes();
    if (!this.legs.length) return;

    const mat = (opacity: number): THREE.MeshBasicMaterial =>
      new THREE.MeshBasicMaterial({ color: COLOR, transparent: true, opacity, depthTest: exploring, depthWrite: false });
    const add = (geo: THREE.BufferGeometry, m: THREE.Material): THREE.Mesh => {
      const mesh = new THREE.Mesh(geo, m);
      mesh.renderOrder = 15;
      this.group.add(mesh);
      return mesh;
    };
    const size = exploring ? 0.35 : 1;
    const segment = (a: THREE.Vector3, b: THREE.Vector3, m: THREE.Material): void => {
      const s = add(new THREE.BoxGeometry(0.6 * size, 0.08, a.distanceTo(b) + 0.6 * size), m);
      s.position.copy(a).add(b).multiplyScalar(0.5);
      s.lookAt(b);
    };

    this.legs.forEach((leg, li) => {
      if (exploring && leg.level !== level) return;
      const active = level === null || leg.level === level;
      const y = floorY(leg.level) + (exploring ? 0.12 : 0.4);
      const path = leg.pts.map(([x, z]) => new THREE.Vector3(x, y, z));
      const m = mat(active ? 0.95 : 0.65);
      let len = 0;
      for (let i = 1; i < path.length; i++) {
        segment(path[i - 1]!, path[i]!, m);
        len += path[i - 1]!.distanceTo(path[i]!);
      }
      for (let offset = 0; offset < len; offset += GAP) {
        const cone = new THREE.ConeGeometry(0.9 * size, 2 * size, 3);
        cone.rotateX(Math.PI / 2); // point along +Z so lookAt() aims it
        cone.scale(1, 0.25, 1);
        const mesh = add(cone, mat(active ? 1 : 0.7));
        this.movers.push({ mesh, path, len, offset });
      }
      // vertical line up the staircase
      const next = this.legs[li + 1];
      if (next && !exploring) {
        const end = path[path.length - 1]!;
        segment(end, new THREE.Vector3(next.pts[0]![0], floorY(next.level) + 0.4, next.pts[0]![1]), mat(0.7));
      }
    });

    // big arrow pointing down at the destination room
    const last = this.legs[this.legs.length - 1]!;
    if (!exploring || last.level === level) {
      const [x, z] = last.pts[last.pts.length - 1]!;
      const head = new THREE.ConeGeometry(1.4 * size, 3 * size, 16);
      head.rotateX(Math.PI);
      this.pin = add(head, mat(1));
      this.pin.renderOrder = 30; // above the room labels
      this.pin.position.set(x, floorY(last.level) + (exploring ? 2.2 : 5), z);
      this.pin.userData['y'] = this.pin.position.y;
    }
    this.update(performance.now());
  }

  /** Call every frame. Returns true if something moved and a re-render is needed. */
  update(now: number): boolean {
    const t = this.still ? 0 : (now / 1000) * 3;
    this.movers.forEach(({ mesh, path, len, offset }) => {
      let d = (offset + t) % len;
      for (let i = 1; i < path.length; i++) {
        const a = path[i - 1]!;
        const b = path[i]!;
        const l = a.distanceTo(b);
        if (d <= l || i === path.length - 1) {
          mesh.position.lerpVectors(a, b, l ? Math.min(1, d / l) : 0);
          mesh.position.y += 0.1;
          mesh.lookAt(b.x, mesh.position.y, b.z);
          break;
        }
        d -= l;
      }
    });
    if (this.pin && !this.still) this.pin.position.y = (this.pin.userData['y'] as number) + Math.sin(now / 250) * 0.3;
    return !this.still && this.movers.length > 0;
  }

  private clearMeshes(): void {
    this.group.children.forEach((o) => {
      const m = o as THREE.Mesh;
      m.geometry.dispose();
      (m.material as THREE.Material).dispose();
    });
    this.group.clear();
    this.movers = [];
    this.pin = null;
  }
}
