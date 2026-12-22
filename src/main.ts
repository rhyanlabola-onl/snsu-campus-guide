/// <reference types="vite/client" />
/**
 * SNSU Interactive Campus Guide - main application
 * Geometry data and its provenance live in ./campusData.ts
 * Requires three >= r152 (uses texture.colorSpace).
 */
import * as THREE from 'three';
import { OrbitControls } from 'three/examples/jsm/controls/OrbitControls.js';
import {
  ANNEX_LOT,
  BUILDINGS,
  COURT_DECK,
  COURT_PLAY,
  FLAG_POLE_AT,
  FLOORS,
  FLOOR_H,
  GATES,
  MAIN_LOT,
  NEIGHBOURS,
  ORIGIN_PX,
  PX_TO_M,
  ROAD_MAGALLANES,
  ROAD_NARCISO,
  ROAD_NORTH,
  ROOMS,
  SIDEWALK_NARCISO,
  VOLUMES,
  WATER_TANKS,
} from './campusData';
import { RouteGuide, computeRoute } from './routeGuide';
import type { BuildingInfo, Pt, Room, RoomKind, Volume } from './campusData';
import {
  DOOR_H,
  EYE_H,
  FULL_WALL_H,
  PLAN_WALL_H,
  WALL_THICK,
  buildWalls,
  computeDoors,
  layoutRoom,
  levelVoids,
  nearStair,
  roomAt,
  roomRect,
  spawnFor,
  spawnOutside,
  stairBlock,
  tryMove,
} from './interior';
import type { Aabb, Door, Furn } from './interior';

// ====================================================================
// Constants & small helpers
// ====================================================================

const NO_CLIP = 10000;
const BAY_M = 4.2;

const ROOM_COLORS: Record<RoomKind, number> = {
  classroom: 0x9cc5e8,
  lab: 0xc3a6e0,
  office: 0xe8c98f,
  service: 0xbdbdbd,
  circulation: 0xf0efe9,
  restroom: 0x9fd8d0,
  stair: 0xf0a860,
  void: 0x000000,
  commercial: 0xf3b6a0,
  hall: 0xa9d6a0,
  unknown: 0xdddddd,
};

const EXPLORE_FLOOR: Record<RoomKind, number> = {
  classroom: 0xcfcfca,
  lab: 0xc9c6cf,
  office: 0xd8c8a8,
  service: 0xbdbab2,
  circulation: 0xb5aa9c,
  restroom: 0xb8d3dc,
  stair: 0xc9c2b4,
  void: 0x000000,
  commercial: 0xd6c9b8,
  hall: 0xc7cdbf,
  unknown: 0xcfcdc6,
};

const roomFloorColor = (r: Room, explore: boolean): number => {
  if (!explore) return ROOM_COLORS[r.kind];
  // corridor of the EB classroom floors: reddish-brown tile (see slides 3, 20, 27)
  if (r.kind === 'circulation' && r.buildingId === 'eb' && r.level >= 3) return 0x8b4a3b;
  return EXPLORE_FLOOR[r.kind];
};

const KIND_LABEL: Record<RoomKind, string> = {
  classroom: 'Classroom / lecture',
  lab: 'Laboratory',
  office: 'Office',
  service: 'Service / storage',
  circulation: 'Corridor',
  restroom: 'Restroom',
  stair: 'Staircase',
  void: 'Open to below',
  commercial: 'Commercial / canteen space',
  hall: 'Hall / lobby / library',
  unknown: 'Space (label unreadable)',
};

const SRC_LABEL: Record<string, string> = {
  read: 'Label read from the plan',
  inferred: 'Number inferred (tag too blurred to read)',
  approx: 'Label read, outline approximate',
};

const px2m = (p: Pt): [number, number] => [
  (p[0] - ORIGIN_PX[0]) * PX_TO_M,
  (p[1] - ORIGIN_PX[1]) * PX_TO_M,
];
const elev = (level: number): number => (level - 1) * FLOOR_H;
const norm = (s: string): string => s.toLowerCase().replace(/[^a-z0-9]/g, '');

function el<K extends keyof HTMLElementTagNameMap>(
  tag: K,
  cls?: string,
  text?: string,
): HTMLElementTagNameMap[K] {
  const e = document.createElement(tag);
  if (cls !== undefined) e.className = cls;
  if (text !== undefined) e.textContent = text;
  return e;
}

function shapeFromPoly(poly: readonly Pt[]): THREE.Shape {
  const sh = new THREE.Shape();
  poly.forEach((p, i) => {
    const [x, z] = px2m(p);
    if (i === 0) sh.moveTo(x, -z);
    else sh.lineTo(x, -z);
  });
  sh.closePath();
  return sh;
}

function flatGeometry(poly: readonly Pt[], y: number): THREE.BufferGeometry {
  const g = new THREE.ShapeGeometry(shapeFromPoly(poly));
  g.rotateX(-Math.PI / 2);
  g.translate(0, y, 0);
  return g;
}

function pointInPoly(p: Pt, poly: readonly Pt[]): boolean {
  let inside = false;
  for (let i = 0, j = poly.length - 1; i < poly.length; j = i++) {
    const a = poly[i] as Pt;
    const b = poly[j] as Pt;
    if (a[1] > p[1] !== b[1] > p[1] && p[0] < ((b[0] - a[0]) * (p[1] - a[1])) / (b[1] - a[1]) + a[0]) {
      inside = !inside;
    }
  }
  return inside;
}

function disposeObject(root: THREE.Object3D): void {
  root.traverse((o: THREE.Object3D) => {
    const anyO = o as THREE.Object3D & {
      geometry?: THREE.BufferGeometry;
      material?: THREE.Material | THREE.Material[];
    };
    if (anyO.geometry) anyO.geometry.dispose();
    const mats = anyO.material;
    if (mats) {
      const list = Array.isArray(mats) ? mats : [mats];
      list.forEach((m) => {
        const withMap = m as THREE.Material & { map?: THREE.Texture | null };
        if (withMap.map && withMap.map.userData['shared'] !== true) withMap.map.dispose();
        m.dispose();
      });
    }
  });
}

// ====================================================================
// Merged, vertex-coloured geometry builder (keeps draw calls low)
// ====================================================================

class ColoredMesh {
  private pos: number[] = [];
  private nor: number[] = [];
  private col: number[] = [];
  private idx: number[] = [];

  private pushFace(n: [number, number, number], pts: number[][], c: THREE.Color): void {
    const base = this.pos.length / 3;
    const a = pts[0] as number[];
    const b = pts[1] as number[];
    const d = pts[2] as number[];
    const ux = (b[0] as number) - (a[0] as number);
    const uy = (b[1] as number) - (a[1] as number);
    const uz = (b[2] as number) - (a[2] as number);
    const vx = (d[0] as number) - (a[0] as number);
    const vy = (d[1] as number) - (a[1] as number);
    const vz = (d[2] as number) - (a[2] as number);
    const cx = uy * vz - uz * vy;
    const cy = uz * vx - ux * vz;
    const cz = ux * vy - uy * vx;
    const flip = cx * n[0] + cy * n[1] + cz * n[2] < 0;
    pts.forEach((p) => {
      this.pos.push(p[0] as number, p[1] as number, p[2] as number);
      this.nor.push(n[0], n[1], n[2]);
      this.col.push(c.r, c.g, c.b);
    });
    if (flip) this.idx.push(base, base + 2, base + 1, base, base + 3, base + 2);
    else this.idx.push(base, base + 1, base + 2, base, base + 2, base + 3);
  }

  /** Upward-facing quad from 4 plan points (metres, x/z). */
  quadUp(p: [number, number][], y: number, color: number): void {
    const c = new THREE.Color(color);
    this.pushFace(
      [0, 1, 0],
      p.map((q) => [q[0], y, q[1]]),
      c,
    );
  }

  rectUp(x0: number, z0: number, x1: number, z1: number, y: number, color: number): void {
    this.quadUp(
      [
        [x0, z0],
        [x1, z0],
        [x1, z1],
        [x0, z1],
      ],
      y,
      color,
    );
  }

  box(
    x0: number,
    y0: number,
    z0: number,
    x1: number,
    y1: number,
    z1: number,
    color: number,
    faces?: Partial<Record<'px' | 'nx' | 'pz' | 'nz', number>>,
  ): void {
    const c = new THREE.Color(color);
    const f = (k: 'px' | 'nx' | 'pz' | 'nz'): THREE.Color => {
      const o = faces?.[k];
      return o === undefined ? c : new THREE.Color(o);
    };
    this.pushFace([0, 1, 0], [[x0, y1, z0], [x1, y1, z0], [x1, y1, z1], [x0, y1, z1]], c);
    this.pushFace([0, -1, 0], [[x0, y0, z0], [x1, y0, z0], [x1, y0, z1], [x0, y0, z1]], c);
    this.pushFace([0, 0, 1], [[x0, y0, z1], [x1, y0, z1], [x1, y1, z1], [x0, y1, z1]], f('pz'));
    this.pushFace([0, 0, -1], [[x0, y0, z0], [x1, y0, z0], [x1, y1, z0], [x0, y1, z0]], f('nz'));
    this.pushFace([1, 0, 0], [[x1, y0, z0], [x1, y0, z1], [x1, y1, z1], [x1, y1, z0]], f('px'));
    this.pushFace([-1, 0, 0], [[x0, y0, z0], [x0, y0, z1], [x0, y1, z1], [x0, y1, z0]], f('nx'));
  }

  /** A box of thickness t centred on the segment a->b (any direction). */
  edgeBox(ax: number, az: number, bx: number, bz: number, t: number, y0: number, y1: number, color: number): void {
    const dx = bx - ax;
    const dz = bz - az;
    const len = Math.hypot(dx, dz);
    if (len < 0.01) return;
    const nx = ((-dz / len) * t) / 2;
    const nz = ((dx / len) * t) / 2;
    const p: [number, number][] = [
      [ax + nx, az + nz],
      [bx + nx, bz + nz],
      [bx - nx, bz - nz],
      [ax - nx, az - nz],
    ];
    const c = new THREE.Color(color);
    this.pushFace(
      [0, 1, 0],
      p.map((q) => [q[0], y1, q[1]]),
      c,
    );
    const cx = (p[0]![0] + p[1]![0] + p[2]![0] + p[3]![0]) / 4;
    const cz = (p[0]![1] + p[1]![1] + p[2]![1] + p[3]![1]) / 4;
    for (let i = 0; i < 4; i += 1) {
      const a = p[i] as [number, number];
      const b = p[(i + 1) % 4] as [number, number];
      let fnx = b[1] - a[1];
      let fnz = -(b[0] - a[0]);
      const l = Math.hypot(fnx, fnz) || 1;
      fnx /= l;
      fnz /= l;
      if (fnx * ((a[0] + b[0]) / 2 - cx) + fnz * ((a[1] + b[1]) / 2 - cz) < 0) {
        fnx = -fnx;
        fnz = -fnz;
      }
      this.pushFace(
        [fnx, 0, fnz],
        [
          [a[0], y0, a[1]],
          [b[0], y0, b[1]],
          [b[0], y1, b[1]],
          [a[0], y1, a[1]],
        ],
        c,
      );
    }
  }

  get isEmpty(): boolean {
    return this.pos.length === 0;
  }

  build(): THREE.BufferGeometry {
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.Float32BufferAttribute(this.pos, 3));
    g.setAttribute('normal', new THREE.Float32BufferAttribute(this.nor, 3));
    g.setAttribute('color', new THREE.Float32BufferAttribute(this.col, 3));
    g.setIndex(this.idx);
    return g;
  }
}

// ====================================================================
// Canvas textures
// ====================================================================

function canvasTexture(w: number, h: number, draw: (ctx: CanvasRenderingContext2D) => void): THREE.CanvasTexture {
  const c = document.createElement('canvas');
  c.width = w;
  c.height = h;
  const ctx = c.getContext('2d');
  if (ctx) draw(ctx);
  const t = new THREE.CanvasTexture(c);
  t.colorSpace = THREE.SRGBColorSpace;
  return t;
}

function hex(n: number): string {
  return `#${n.toString(16).padStart(6, '0')}`;
}

type FacadeStyle = 'plain' | 'lattice';

function facadeTexture(wall: number, style: FacadeStyle, aniso: number): THREE.CanvasTexture {
  const t = canvasTexture(256, 256, (ctx) => {
    // wall with a very light darkening towards the bottom of each storey
    ctx.fillStyle = hex(wall);
    ctx.fillRect(0, 0, 256, 256);
    ctx.fillStyle = 'rgba(0,0,0,0.08)';
    ctx.fillRect(0, 128, 256, 128);
    // slab band top & bottom
    ctx.fillStyle = 'rgba(0,0,0,0.13)';
    ctx.fillRect(0, 0, 256, 12);
    ctx.fillRect(0, 244, 256, 12);
    // window recess shadow
    ctx.fillStyle = 'rgba(0,0,0,0.22)';
    ctx.fillRect(44, 56, 168, 142);
    // glass
    const glass = ctx.createLinearGradient(0, 62, 0, 190);
    glass.addColorStop(0, '#9cc3d6');
    glass.addColorStop(1, '#5e8ea6');
    ctx.fillStyle = glass;
    ctx.fillRect(50, 62, 156, 128);
    if (style === 'lattice') {
      // diagonal lattice screen seen on the EB facade photos
      ctx.strokeStyle = 'rgba(245,248,250,0.92)';
      ctx.lineWidth = 5;
      ctx.beginPath();
      for (let k = -128; k <= 156; k += 26) {
        ctx.moveTo(50 + k, 62);
        ctx.lineTo(50 + k + 128, 190);
        ctx.moveTo(206 - k, 62);
        ctx.lineTo(206 - k - 128, 190);
      }
      ctx.save();
      ctx.beginPath();
      ctx.rect(50, 62, 156, 128);
      ctx.clip();
      ctx.stroke();
      ctx.restore();
    } else {
      ctx.fillStyle = 'rgba(255,255,255,0.3)';
      ctx.beginPath();
      ctx.moveTo(50, 62);
      ctx.lineTo(120, 62);
      ctx.lineTo(70, 190);
      ctx.lineTo(50, 190);
      ctx.closePath();
      ctx.fill();
      ctx.strokeStyle = '#4b5a64';
      ctx.lineWidth = 5;
      ctx.beginPath();
      ctx.moveTo(128, 62);
      ctx.lineTo(128, 190);
      ctx.moveTo(50, 126);
      ctx.lineTo(206, 126);
      ctx.stroke();
    }
    // frame + sill
    ctx.strokeStyle = '#3f4c55';
    ctx.lineWidth = 7;
    ctx.strokeRect(50, 62, 156, 128);
    ctx.fillStyle = 'rgba(255,255,255,0.55)';
    ctx.fillRect(40, 192, 176, 10);
    ctx.fillStyle = 'rgba(0,0,0,0.18)';
    ctx.fillRect(40, 202, 176, 4);
  });
  t.wrapS = THREE.RepeatWrapping;
  t.wrapT = THREE.RepeatWrapping;
  t.anisotropy = aniso;
  const ry = 1 / FLOOR_H;
  t.repeat.set(1 / BAY_M, ry);
  t.offset.set(0, (((-ry) % 1) + 1) % 1);
  return t;
}

function roofTexture(aniso: number): THREE.CanvasTexture {
  const t = canvasTexture(128, 128, (ctx) => {
    ctx.fillStyle = '#3f8f52';
    ctx.fillRect(0, 0, 128, 128);
    for (let i = 0; i < 8; i += 1) {
      ctx.fillStyle = i % 2 === 0 ? 'rgba(255,255,255,0.14)' : 'rgba(0,0,0,0.16)';
      ctx.fillRect(i * 16, 0, 16, 128);
    }
  });
  t.wrapS = THREE.RepeatWrapping;
  t.wrapT = THREE.RepeatWrapping;
  t.anisotropy = aniso;
  t.repeat.set(1 / 1.6, 1 / 1.6);
  return t;
}

function ceilingTexture(aniso: number): THREE.CanvasTexture {
  const t = canvasTexture(64, 64, (ctx) => {
    ctx.fillStyle = '#f1f1ec';
    ctx.fillRect(0, 0, 64, 64);
    ctx.strokeStyle = '#c9c9c2';
    ctx.lineWidth = 3;
    ctx.strokeRect(0, 0, 64, 64);
  });
  t.wrapS = THREE.RepeatWrapping;
  t.wrapT = THREE.RepeatWrapping;
  t.anisotropy = aniso;
  t.repeat.set(1 / 0.6, 1 / 0.6);
  return t;
}

function fitFont(ctx: CanvasRenderingContext2D, text: string, maxW: number, startPx: number, weight: string): void {
  let px = startPx;
  ctx.font = `${weight} ${px}px "Segoe UI", Arial, sans-serif`;
  while (ctx.measureText(text).width > maxW && px > 11) {
    px -= 2;
    ctx.font = `${weight} ${px}px "Segoe UI", Arial, sans-serif`;
  }
}

function labelSprite(
  lines: string[],
  widthM: number,
  opts: { bg: string; fg: string; accent?: string; aspect?: number; depth?: boolean },
): THREE.Sprite {
  const aspect = opts.aspect ?? 2;
  const cw = 256 * (aspect >= 3 ? 2 : 1);
  const ch = Math.round(cw / aspect);
  const tex = canvasTexture(cw, ch, (ctx) => {
    ctx.fillStyle = opts.bg;
    const rx = 4;
    const ry = 4;
    const rw = cw - 8;
    const rh = ch - 8;
    const rr = 14;
    ctx.beginPath();
    ctx.moveTo(rx + rr, ry);
    ctx.arcTo(rx + rw, ry, rx + rw, ry + rh, rr);
    ctx.arcTo(rx + rw, ry + rh, rx, ry + rh, rr);
    ctx.arcTo(rx, ry + rh, rx, ry, rr);
    ctx.arcTo(rx, ry, rx + rw, ry, rr);
    ctx.closePath();
    ctx.fill();
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    const first = lines[0] ?? '';
    const second = lines[1];
    if (second === undefined) {
      ctx.fillStyle = opts.fg;
      fitFont(ctx, first, cw - 28, Math.round(ch * 0.46), '700');
      ctx.fillText(first, cw / 2, ch / 2);
    } else {
      ctx.fillStyle = opts.accent ?? opts.fg;
      fitFont(ctx, first, cw - 28, Math.round(ch * 0.34), '800');
      ctx.fillText(first, cw / 2, ch * 0.34);
      ctx.fillStyle = opts.fg;
      fitFont(ctx, second, cw - 28, Math.round(ch * 0.24), '600');
      ctx.fillText(second, cw / 2, ch * 0.72);
    }
  });
  const mat = new THREE.SpriteMaterial({ map: tex, transparent: true, depthTest: opts.depth === true, depthWrite: false });
  const s = new THREE.Sprite(mat);
  s.scale.set(widthM, widthM / aspect, 1);
  s.renderOrder = 20;
  s.raycast = () => undefined;
  return s;
}

function groundText(text: string, widthM: number, color: string): THREE.Mesh {
  const aspect = 8;
  const tex = canvasTexture(1024, 128, (ctx) => {
    ctx.fillStyle = color;
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    fitFont(ctx, text, 990, 84, '700');
    ctx.fillText(text, 512, 64);
  });
  const mat = new THREE.MeshBasicMaterial({ map: tex, transparent: true, depthWrite: false });
  const m = new THREE.Mesh(new THREE.PlaneGeometry(widthM, widthM / aspect), mat);
  m.rotation.x = -Math.PI / 2;
  m.renderOrder = 2;
  return m;
}

// ====================================================================
// Application
// ====================================================================

/** Box in an item's local frame (lx = sideways, lz = forward) -> world axis-aligned box. */
function lbox(
  m: ColoredMesh,
  it: Furn,
  y0: number,
  y1: number,
  lx0: number,
  lz0: number,
  lx1: number,
  lz1: number,
  color: number,
): void {
  const rx = -it.fz;
  const rz = it.fx;
  const ax = it.x + rx * lx0 + it.fx * lz0;
  const az = it.z + rz * lx0 + it.fz * lz0;
  const bx = it.x + rx * lx1 + it.fx * lz1;
  const bz = it.z + rz * lx1 + it.fz * lz1;
  m.box(Math.min(ax, bx), y0, Math.min(az, bz), Math.max(ax, bx), y1, Math.max(az, bz), color);
}

function addFurniture(it: Furn, floorY: number, ceilY: number, solid: ColoredMesh, lights: ColoredMesh): void {
  const y = floorY;
  switch (it.kind) {
    case 'chair':
      lbox(solid, it, y + 0.42, y + 0.46, -0.22, -0.21, 0.22, 0.21, 0xf1f1ee);
      lbox(solid, it, y + 0.46, y + 0.88, -0.22, -0.23, 0.22, -0.19, 0xf1f1ee);
      lbox(solid, it, y, y + 0.42, -0.22, -0.2, -0.19, 0.2, 0xdcdcd8);
      lbox(solid, it, y, y + 0.42, 0.19, -0.2, 0.22, 0.2, 0xdcdcd8);
      lbox(solid, it, y + 0.46, y + 0.7, 0.2, -0.1, 0.23, -0.02, 0xdcdcd8);
      lbox(solid, it, y + 0.7, y + 0.73, 0.1, -0.08, 0.5, 0.3, 0xf1f1ee);
      break;
    case 'bench': {
      const w = it.w ?? 3;
      const d = it.d ?? 0.9;
      lbox(solid, it, y + 0.78, y + 0.84, -w / 2, -d / 2, w / 2, d / 2, 0x7e8c8d);
      lbox(solid, it, y, y + 0.78, -w / 2 + 0.05, -d / 2 + 0.05, -w / 2 + 0.11, d / 2 - 0.05, 0x5d6b6b);
      lbox(solid, it, y, y + 0.78, w / 2 - 0.11, -d / 2 + 0.05, w / 2 - 0.05, d / 2 - 0.05, 0x5d6b6b);
      break;
    }
    case 'desk': {
      const w = it.w ?? 1.4;
      const d = it.d ?? 0.7;
      lbox(solid, it, y + 0.72, y + 0.76, -w / 2, -d / 2, w / 2, d / 2, 0x8a6a46);
      lbox(solid, it, y + 0.1, y + 0.72, -w / 2 + 0.03, d / 2 - 0.05, w / 2 - 0.03, d / 2 - 0.02, 0x6f5436);
      lbox(solid, it, y, y + 0.72, -w / 2 + 0.02, -d / 2 + 0.05, -w / 2 + 0.07, d / 2 - 0.05, 0x6f5436);
      lbox(solid, it, y, y + 0.72, w / 2 - 0.07, -d / 2 + 0.05, w / 2 - 0.02, d / 2 - 0.05, 0x6f5436);
      break;
    }
    case 'board': {
      const w = it.w ?? 3.6;
      lbox(solid, it, y + 0.95, y + 2.25, -w / 2 - 0.05, -0.03, w / 2 + 0.05, 0.03, 0x7b838a);
      lbox(solid, it, y + 1.0, y + 2.2, -w / 2, -0.02, w / 2, 0.04, 0xfafafa);
      break;
    }
    case 'tv': {
      const w = it.w ?? 1.1;
      lbox(solid, it, y + 1.5, y + 2.15, -w / 2, -0.04, w / 2, 0.04, 0x111418);
      break;
    }
    case 'fan': {
      const hh = ceilY - 0.42;
      lbox(solid, it, ceilY - 0.4, ceilY, -0.03, -0.03, 0.03, 0.03, 0x6b6f73);
      lbox(solid, it, hh, hh + 0.025, -0.6, -0.07, 0.6, 0.07, 0xd9d9d6);
      lbox(solid, it, hh, hh + 0.025, -0.07, -0.6, 0.07, 0.6, 0xd9d9d6);
      break;
    }
    case 'light':
      lbox(lights, it, ceilY - 0.03, ceilY, -0.6, -0.3, 0.6, 0.3, 0xfffbe8);
      break;
    default:
      break;
  }
}

function addStairs(m: ColoredMesh, r: Room, floorY: number): Aabb {
  const sb = stairBlock(r);
  const B = sb.box;
  const n = sb.steps;
  for (let i = 0; i < n; i += 1) {
    const top = floorY + 0.16 * (i + 1);
    if (sb.alongX) {
      const w = (B.x1 - B.x0) / n;
      m.box(B.x0 + i * w, floorY, B.z0, B.x0 + (i + 1) * w, top, B.z1, 0xb9b4a8);
    } else {
      const d = (B.z1 - B.z0) / n;
      m.box(B.x0, floorY, B.z0 + i * d, B.x1, top, B.z0 + (i + 1) * d, 0xb9b4a8);
    }
  }
  return B;
}

interface VolumeRuntime {
  vol: Volume;
  plane: THREE.Plane;
  meshes: THREE.Mesh[];
}

interface BuildingRuntime {
  info: BuildingInfo;
  volumes: VolumeRuntime[];
  outline: THREE.Group;
  tag: THREE.Sprite;
  bbox: THREE.Box3;
}

interface FloorView {
  level: number;
  group: THREE.Group;
  roomMesh: THREE.Mesh | null;
  quadRooms: Room[];
  slabMats: Map<string, THREE.MeshLambertMaterial>;
  labels: THREE.Group;
  solids: Aabb[];
  voidBoxes: Aabb[];
  doors: Map<string, Door[]>;
}

interface CamAnim {
  t0: number;
  dur: number;
  fromPos: THREE.Vector3;
  toPos: THREE.Vector3;
  fromTarget: THREE.Vector3;
  toTarget: THREE.Vector3;
}

const STYLE = `
:root{--g1:#0d4a37;--g2:#14684d;--gold:#f2c230;--ink:#1d2a26;--mut:#5d6b66;--bg:#f3f5f2;--card:#ffffff;--line:#dde3df}
#snsu-root{position:fixed;inset:0;z-index:50;display:grid;grid-template-columns:300px 1fr;grid-template-rows:56px 1fr;
 font-family:"Segoe UI",system-ui,Arial,sans-serif;color:var(--ink);background:var(--bg);text-align:left;font-size:14px}
#snsu-root *{box-sizing:border-box}
#snsu-root button{font:inherit;cursor:pointer}
.sn-bar{grid-column:1/3;display:flex;align-items:center;gap:14px;padding:0 14px;background:var(--g1);color:#fff;position:relative;z-index:5}
.sn-brand{display:flex;align-items:center;gap:10px;font-weight:700;font-size:17px;white-space:nowrap}
.sn-logo{width:30px;height:30px;border-radius:8px;background:var(--gold);color:var(--g1);display:grid;place-items:center;font-weight:800}
.sn-search{position:relative;flex:1;max-width:460px;margin-left:auto}
.sn-search input{width:100%;padding:8px 12px;border-radius:8px;border:0;font:inherit;outline:2px solid transparent}
.sn-search input:focus{outline-color:var(--gold)}
.sn-results{position:absolute;top:38px;left:0;right:0;background:var(--card);color:var(--ink);border-radius:8px;
 box-shadow:0 8px 24px rgba(0,0,0,.25);list-style:none;margin:0;padding:4px;max-height:340px;overflow:auto;display:none;z-index:10}
.sn-results.open{display:block}
.sn-results button{width:100%;text-align:left;border:0;background:none;padding:7px 9px;border-radius:6px;color:inherit}
.sn-results button:hover,.sn-results button:focus{background:#eaf3ee;outline:none}
.sn-results small{display:block;color:var(--mut)}
.sn-actions{display:flex;gap:8px}
.sn-btn{border:1px solid rgba(255,255,255,.4);background:transparent;color:#fff;padding:7px 12px;border-radius:8px}
.sn-btn:hover{background:rgba(255,255,255,.14)}
.sn-btn.gold{background:var(--gold);color:var(--g1);border-color:var(--gold);font-weight:700}
.sn-side{background:var(--card);border-right:1px solid var(--line);overflow:auto;padding:12px;display:flex;flex-direction:column;gap:14px}
.sn-side h2{font-size:11px;letter-spacing:.08em;text-transform:uppercase;color:var(--mut);margin:0 0 6px}
.sn-floors{display:grid;grid-template-columns:repeat(3,1fr);gap:6px}
.sn-chip{border:1px solid var(--line);background:#fff;border-radius:8px;padding:7px 4px;text-align:center;color:var(--ink)}
.sn-chip:hover{border-color:var(--g2)}
.sn-chip.on{background:var(--g1);color:#fff;border-color:var(--g1)}
.sn-cov{font-size:12px;color:var(--mut);margin-top:6px;line-height:1.35}
.sn-list{display:flex;flex-direction:column;gap:3px}
.sn-item{border:0;background:none;text-align:left;padding:7px 8px;border-radius:7px;color:var(--ink);line-height:1.25}
.sn-item:hover{background:#eef4f0}
.sn-item.on{background:#fff4cc;outline:1px solid var(--gold)}
.sn-item small{display:block;color:var(--mut)}
.sn-check{display:flex;gap:8px;align-items:center;font-size:13px}
.sn-view{position:relative;min-width:0;min-height:0;overflow:hidden;background:#dfe9f2}
.sn-gl{display:block;width:100%;height:100%;touch-action:none}
.sn-info{position:absolute;top:12px;right:12px;width:min(340px,calc(100% - 24px));max-height:calc(100% - 60px);overflow:auto;
 background:var(--card);border:1px solid var(--line);border-radius:12px;box-shadow:0 6px 22px rgba(0,0,0,.16);padding:14px}
.sn-info h3{margin:0 0 4px;font-size:16px}
.sn-info p{margin:6px 0;line-height:1.4}
.sn-tag{display:inline-block;font-size:11px;padding:2px 8px;border-radius:99px;background:#e6f2ec;color:var(--g1);margin-right:4px}
.sn-tag.warn{background:#fff1c9;color:#7a5600}
.sn-rooms{display:flex;flex-direction:column;gap:2px;max-height:210px;overflow:auto;margin-top:6px;border-top:1px solid var(--line);padding-top:6px}
.sn-rooms button{border:0;background:none;text-align:left;padding:4px 6px;border-radius:6px;font-size:13px}
.sn-rooms button:hover{background:#eef4f0}
.sn-x{float:right;border:0;background:none;font-size:18px;line-height:1;color:var(--mut)}
.sn-foot{position:absolute;left:12px;bottom:10px;max-width:min(520px,calc(100% - 24px));font-size:11.5px;color:#34413c;
 background:rgba(255,255,255,.82);padding:6px 10px;border-radius:8px;line-height:1.35;pointer-events:none}
.sn-menu{display:none}
.sn-hud{position:absolute;top:10px;left:50%;transform:translateX(-50%);display:none;flex-direction:column;align-items:center;gap:6px;
 background:rgba(13,74,55,.93);color:#fff;padding:8px 12px;border-radius:12px;max-width:min(580px,calc(100% - 24px));z-index:4;text-align:center}
.sn-hud-t{font-weight:700}
.sn-hud-h{font-size:12px;opacity:.85}
.sn-hud-b{display:flex;gap:6px;flex-wrap:wrap;justify-content:center}
.sn-act{border:1px solid var(--line);background:#fff;color:var(--ink);padding:6px 10px;border-radius:8px}
.sn-act:disabled{opacity:.4;cursor:default}
.sn-act.dark{background:var(--g1);color:#fff;border-color:var(--g1)}
.sn-mini{pointer-events:none;position:absolute;right:12px;bottom:12px;width:170px;height:170px;border-radius:10px;border:2px solid #fff;box-shadow:0 4px 14px rgba(0,0,0,.3);display:none;background:#fff}
.sn-pad{position:absolute;left:12px;bottom:12px;display:none;grid-template-columns:repeat(3,50px);grid-template-rows:repeat(2,50px);gap:6px;touch-action:none}
.sn-pad button{border-radius:12px;border:0;background:rgba(13,74,55,.82);color:#fff;font-size:18px;touch-action:none}
@media (pointer:coarse){.sn-exploring .sn-pad{display:grid}}
.sn-exploring .sn-info,.sn-exploring .sn-foot{display:none}
.sn-toast{position:absolute;left:50%;bottom:18px;transform:translateX(-50%);background:#1d2a26;color:#fff;padding:8px 14px;border-radius:10px;z-index:6;max-width:90%}
.sn-select{font:inherit;padding:4px 6px;border-radius:6px;border:1px solid var(--line)}
@media (max-width:860px){
 #snsu-root{grid-template-columns:1fr;grid-template-rows:56px 1fr}
 .sn-bar{grid-column:1}
 .sn-menu{display:inline-block}
 .sn-brand span.t{display:none}
 .sn-side{position:absolute;z-index:6;top:56px;bottom:0;left:0;width:min(320px,88vw);transform:translateX(-102%);transition:transform .2s}
 .sn-side.open{transform:none}
 .sn-info{top:auto;bottom:8px;right:8px;max-height:44%}
 .sn-foot{display:none}
}
`;

function startApp(): () => void {
  const cleanups: Array<() => void> = [];
  const listen = <T extends EventTarget>(t: T, type: string, fn: EventListenerOrEventListenerObject, opts?: AddEventListenerOptions): void => {
    t.addEventListener(type, fn, opts);
    cleanups.push(() => t.removeEventListener(type, fn, opts));
  };

  // ------------------------------------------------------------------
  // DOM
  // ------------------------------------------------------------------
  const styleEl = el('style');
  styleEl.textContent = STYLE;
  document.head.appendChild(styleEl);

  const root = el('div');
  root.id = 'snsu-root';
  document.body.appendChild(root);

  const bar = el('header', 'sn-bar');
  const menuBtn = el('button', 'sn-btn sn-menu', 'Menu');
  const brand = el('div', 'sn-brand');
  const logo = el('div', 'sn-logo', 'S');
  const title = el('span', 't', 'SNSU Interactive Campus Guide');
  brand.append(logo, title);
  const searchWrap = el('div', 'sn-search');
  const searchInput = el('input');
  searchInput.type = 'search';
  searchInput.placeholder = 'Search room or building, e.g. "EB 301", canteen, library';
  searchInput.setAttribute('aria-label', 'Search rooms and buildings');
  const results = el('ul', 'sn-results');
  searchWrap.append(searchInput, results);
  const actions = el('div', 'sn-actions');
  const btnReset = el('button', 'sn-btn gold', 'Reset view');
  const btnEb = el('button', 'sn-btn', 'Go to EB 301');
  const btnExplore = el('button', 'sn-btn', 'Explore interior');
  actions.append(btnExplore, btnEb, btnReset);
  bar.append(menuBtn, brand, searchWrap, actions);

  const side = el('aside', 'sn-side');
  const floorsBox = el('div');
  floorsBox.append(el('h2', undefined, 'View'));
  const floorsGrid = el('div', 'sn-floors');
  const floorCov = el('div', 'sn-cov');
  floorsBox.append(floorsGrid, floorCov);
  const optBox = el('div');
  const labelsLabel = el('label', 'sn-check');
  const labelsChk = el('input');
  labelsChk.type = 'checkbox';
  labelsChk.checked = true;
  labelsLabel.append(labelsChk, document.createTextNode('Show labels'));
  const qLabel = el('label', 'sn-check');
  const qSel = el('select', 'sn-select');
  ([
    ['fast', 'Fast'],
    ['smooth', 'Smooth (default)'],
    ['ultra', 'Ultra'],
  ] as const).forEach(([v, t]) => {
    const o = el('option', undefined, t);
    o.value = v;
    qSel.append(o);
  });
  qSel.value = 'smooth';
  qLabel.append(document.createTextNode('Graphics '), qSel);
  const gateLabel = el('label', 'sn-check');
  const gateSel = el('select', 'sn-select');
  GATES.forEach((g, i) => {
    const o = el('option', undefined, g.name);
    o.value = String(i);
    gateSel.append(o);
  });
  gateSel.value = String(Math.max(0, GATES.findIndex((g) => /main/i.test(g.name))));
  gateLabel.append(document.createTextNode('Start from '), gateSel);
  optBox.append(gateLabel, labelsLabel, qLabel);
  const listBox = el('div');
  listBox.append(el('h2', undefined, 'Buildings & facilities'));
  const list = el('div', 'sn-list');
  listBox.append(list);
  side.append(floorsBox, optBox, listBox);

  const view = el('main', 'sn-view');
  const info = el('div', 'sn-info');
  const foot = el(
    'div',
    'sn-foot',
    'Approximate model digitised from photographed floor plans. Dimensions are proportional, not surveyed. Drag: rotate · Right-drag: pan · Wheel: zoom · Click: select.',
  );
  const hud = el('div', 'sn-hud');
  const hudTitle = el('div', 'sn-hud-t', '');
  const hudHint = el(
    'div',
    'sn-hud-h',
    'W A S D / arrows: move · drag: look · Shift: run · E / Q: stairs up / down · Esc: exit',
  );
  const hudBtns = el('div', 'sn-hud-b');
  const btnDown = el('button', 'sn-act', '▼ Down');
  const btnUp = el('button', 'sn-act', '▲ Up');
  const btnExit = el('button', 'sn-act dark', 'Exit explore');
  hudBtns.append(btnDown, btnUp, btnExit);
  hud.append(hudTitle, hudHint, hudBtns);
  const mini = el('canvas', 'sn-mini');
  mini.width = 200;
  mini.height = 200;
  const pad = el('div', 'sn-pad');
  const padDefs: Array<['f' | 'b' | 'l' | 'r', string, string, string]> = [
    ['f', '▲', '2', '1'],
    ['l', '◀', '1', '2'],
    ['b', '▼', '2', '2'],
    ['r', '▶', '3', '2'],
  ];
  const padBtns = padDefs.map(([k, label, col, row]) => {
    const b = el('button', undefined, label);
    b.style.gridColumn = col;
    b.style.gridRow = row;
    pad.append(b);
    return { b, k };
  });
  view.append(info, foot, hud, mini, pad);
  root.append(bar, side, view);

  // ------------------------------------------------------------------
  // Three.js core
  // ------------------------------------------------------------------
  const scene = new THREE.Scene();
  scene.background = new THREE.Color(0xdfe9f2);
  const camera = new THREE.PerspectiveCamera(45, 1, 1, 2600);
  const renderer = new THREE.WebGLRenderer({ antialias: true, powerPreference: 'high-performance' });
  renderer.setPixelRatio(1);
  renderer.localClippingEnabled = true;
  renderer.domElement.classList.add('sn-gl');
  view.insertBefore(renderer.domElement, info);

  const hemi = new THREE.HemisphereLight(0xffffff, 0x8a9a8e, 0.95);
  scene.add(hemi);
  const sun = new THREE.DirectionalLight(0xffffff, 0.75);
  sun.position.set(-120, 220, 160);
  scene.add(sun);

  const controls = new OrbitControls(camera, renderer.domElement);
  controls.enableDamping = true;
  controls.dampingFactor = 0.09;
  controls.maxPolarAngle = 1.45;
  controls.minDistance = 8;
  controls.maxDistance = 520;
  controls.screenSpacePanning = false;

  let needsRender = true;
  let anim: CamAnim | null = null;
  controls.addEventListener('change', () => {
    needsRender = true;
  });
  controls.addEventListener('start', () => {
    anim = null;
  });

  const texCache = new Map<string, THREE.CanvasTexture>();

  // Graphics quality: pixel ratio (supersampling) + texture filtering
  type Quality = 'fast' | 'smooth' | 'ultra';
  const maxAniso = renderer.capabilities.getMaxAnisotropy();
  let quality: Quality = 'smooth';
  const anisoFor = (q: Quality): number => (q === 'fast' ? 1 : Math.min(q === 'ultra' ? 8 : 4, maxAniso));
  const roofTex = roofTexture(anisoFor(quality));
  const ceilTex = ceilingTexture(anisoFor(quality));
  roofTex.userData['shared'] = true;
  ceilTex.userData['shared'] = true;

  // ------------------------------------------------------------------
  // Site: ground, lots, roads, gates
  // ------------------------------------------------------------------
  const site = new THREE.Group();
  scene.add(site);

  const ground = new THREE.Mesh(
    new THREE.PlaneGeometry(2600, 2600),
    new THREE.MeshLambertMaterial({ color: 0xc8d6bb }),
  );
  ground.rotation.x = -Math.PI / 2;
  site.add(ground);

  const addFlat = (poly: Pt[], y: number, color: number): void => {
    site.add(new THREE.Mesh(flatGeometry(poly, y), new THREE.MeshLambertMaterial({ color })));
  };
  addFlat(MAIN_LOT, 0.03, 0xdad6ca);
  addFlat(ANNEX_LOT, 0.03, 0xc9d9b4);
  addFlat(SIDEWALK_NARCISO, 0.05, 0xe6e3dc);
  addFlat(ROAD_NARCISO, 0.06, 0x4a4e55);
  addFlat(ROAD_MAGALLANES, 0.06, 0x4a4e55);
  addFlat(ROAD_NORTH, 0.06, 0x4a4e55);

  // Road dashes (single merged mesh)
  {
    const dashes = new ColoredMesh();
    for (let x = 10; x < 880; x += 46) {
      const [x0, z0] = px2m([x, 1131]);
      const [x1, z1] = px2m([x + 24, 1134]);
      dashes.rectUp(x0, z0, x1, z1, 0.09, 0xf1f1e8);
    }
    for (let k = 0; k < 18; k += 1) {
      const t0 = 0.03 + k * 0.053;
      const t1 = t0 + 0.028;
      const at = (t: number): Pt => [627 + 126 * t, 255 + 851 * t];
      const a = at(t0);
      const b = at(t1);
      const [ax, az] = px2m([a[0] - 2, a[1]]);
      const [bx, bz] = px2m([b[0] - 2, b[1]]);
      const [cx, cz] = px2m([b[0] + 2, b[1]]);
      const [dx, dz] = px2m([a[0] + 2, a[1]]);
      dashes.quadUp(
        [
          [ax, az],
          [bx, bz],
          [cx, cz],
          [dx, dz],
        ],
        0.09,
        0xf1f1e8,
      );
    }
    site.add(new THREE.Mesh(dashes.build(), new THREE.MeshBasicMaterial({ vertexColors: true })));
  }

  const roadLabel = (text: string, at: Pt, widthM: number, rotY: number, color: string): void => {
    const m = groundText(text, widthM, color);
    const [x, z] = px2m(at);
    m.position.set(x, 0.12, z);
    m.rotation.z = rotY;
    site.add(m);
  };
  roadLabel('NARCISO STREET', [330, 1124], 70, 0, '#ffffff');
  roadLabel('MAGALLANES EXTENSION', [693, 700], 80, -(Math.PI / 2 - 0.147), '#ffffff');
  roadLabel('To Surigao Norte High School', [300, 272], 55, 0.01, '#ffffff');
  NEIGHBOURS.forEach((n) => {
    const rot = n.name.startsWith('Surigao') ? Math.PI / 2 : 0;
    roadLabel(n.name, n.at, 60, rot, '#4a5a50');
  });

  // Gates (one merged mesh) + name sprites
  const gateLabels = new THREE.Group();
  {
    const gm = new ColoredMesh();
    GATES.forEach((g) => {
      const [x, z] = px2m(g.at);
      gm.box(x - 2.2, 0, z - 0.25, x - 1.8, 3.2, z + 0.25, 0xd24a2f);
      gm.box(x + 1.8, 0, z - 0.25, x + 2.2, 3.2, z + 0.25, 0xd24a2f);
      gm.box(x - 2.2, 3.0, z - 0.25, x + 2.2, 3.4, z + 0.25, 0xd24a2f);
      const s = labelSprite([g.name], 16, { bg: 'rgba(210,74,47,0.92)', fg: '#ffffff', aspect: 4 });
      s.position.set(x, 6, z);
      gateLabels.add(s);
    });
    site.add(new THREE.Mesh(gm.build(), new THREE.MeshLambertMaterial({ vertexColors: true })));
    scene.add(gateLabels);
  }

  // Water tanks
  WATER_TANKS.forEach((poly) => {
    const g = new THREE.ExtrudeGeometry(shapeFromPoly(poly), { depth: 6, bevelEnabled: false });
    g.rotateX(-Math.PI / 2);
    site.add(new THREE.Mesh(g, new THREE.MeshLambertMaterial({ color: 0xe3e7ea })));
  });

  // Flag pole in the courtyard
  {
    const [x, z] = px2m(FLAG_POLE_AT);
    const pole = new THREE.Mesh(
      new THREE.CylinderGeometry(0.12, 0.12, 11, 8),
      new THREE.MeshLambertMaterial({ color: 0xcfd2d4 }),
    );
    pole.position.set(x, 5.5, z);
    site.add(pole);
    const flag = new THREE.Mesh(
      new THREE.PlaneGeometry(2.4, 1.4),
      new THREE.MeshLambertMaterial({ color: 0x1f5fa8, side: THREE.DoubleSide }),
    );
    flag.position.set(x + 1.3, 10, z);
    site.add(flag);
  }

  // ------------------------------------------------------------------
  // Buildings
  // ------------------------------------------------------------------
  const buildingsGroup = new THREE.Group();
  scene.add(buildingsGroup);
  const buildingMap = new Map<string, BuildingRuntime>();
  const pickables: THREE.Object3D[] = [];
  const tagGroup = new THREE.Group();
  scene.add(tagGroup);

  const shortName = (n: string): string => n.replace(/\s*\(.*?\)/g, '').trim();

  const hipGeometry = (x0: number, z0: number, x1: number, z1: number, y: number): THREE.BufferGeometry => {
    const w = x1 - x0;
    const d = z1 - z0;
    const h = Math.min(4.5, (Math.min(w, d) / 2) * 0.35);
    const A = [x0, y, z0];
    const B = [x1, y, z0];
    const C = [x1, y, z1];
    const D = [x0, y, z1];
    const pos: number[] = [];
    const tri = (a: number[], b: number[], c: number[]): void => {
      pos.push(...a, ...b, ...c);
    };
    const quad = (a: number[], b: number[], c: number[], e: number[]): void => {
      tri(a, b, c);
      tri(a, c, e);
    };
    if (w >= d) {
      const zc = (z0 + z1) / 2;
      const r0 = [x0 + d / 2, y + h, zc];
      const r1 = [x1 - d / 2, y + h, zc];
      quad(D, C, r1, r0);
      quad(B, A, r0, r1);
      tri(A, D, r0);
      tri(C, B, r1);
    } else {
      const xc = (x0 + x1) / 2;
      const r0 = [xc, y + h, z0 + w / 2];
      const r1 = [xc, y + h, z1 - w / 2];
      quad(A, D, r1, r0);
      quad(C, B, r0, r1);
      tri(B, A, r0);
      tri(D, C, r1);
    }
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
    const uv: number[] = [];
    for (let i = 0; i < pos.length; i += 3) uv.push(pos[i] as number, pos[i + 2] as number);
    g.setAttribute('uv', new THREE.Float32BufferAttribute(uv, 2));
    g.computeVertexNormals();
    return g;
  };

  // Exterior trim: plinth, storey bands, parapets, roof headhouses, shopfronts, lobby canopy
  const volumeDetails = (vol: Volume, plane: THREE.Plane): THREE.Mesh | null => {
    const dm = new ColoredMesh();
    const pts = vol.poly.map((q) => px2m(q));
    const h = vol.storeys * FLOOR_H;
    for (let i = 0; i < pts.length; i += 1) {
      const a = pts[i] as [number, number];
      const b = pts[(i + 1) % pts.length] as [number, number];
      dm.edgeBox(a[0], a[1], b[0], b[1], 0.55, 0, 0.8, 0x9a9486);
      for (let k = 1; k < vol.storeys; k += 1) {
        dm.edgeBox(a[0], a[1], b[0], b[1], 0.42, k * FLOOR_H - 0.1, k * FLOOR_H + 0.14, 0xcdc6b0);
      }
      if (vol.roof !== 'hip') {
        dm.edgeBox(a[0], a[1], b[0], b[1], 0.32, h, h + (vol.roof === 'flat' ? 0.95 : 0.55), vol.roof === 'flat' ? 0xd9d5c9 : 0xc9d3c4);
      }
    }
    if (vol.roof === 'flat') {
      ROOMS.filter((r) => r.buildingId === vol.buildingId && r.level === vol.storeys && r.kind === 'stair').forEach((r) => {
        const R = roomRect(r);
        const cx = (R.x0 + R.x1) / 2;
        dm.box(R.x0 + 0.3, h, R.z0 + 0.3, R.x1 - 0.3, h + 2.9, R.z1 - 0.3, 0xd9d5c9);
        dm.box(cx - 0.5, h, R.z1 - 0.32, cx + 0.5, h + 2.1, R.z1 - 0.26, 0x3a444c);
      });
    }
    if (vol.id === 'v-eb') {
      const wallZ = px2m([0, 1092])[1];
      ROOMS.filter(
        (r) => r.level === 1 && r.buildingId === 'eb' && (r.kind === 'commercial' || r.kind === 'hall') && r.y1 >= 1085,
      ).forEach((r) => {
        const R = roomRect(r);
        const cx = (R.x0 + R.x1) / 2;
        const w = R.x1 - R.x0;
        if (r.name === 'Lobby') {
          dm.box(R.x0 + 0.8, 0, wallZ - 0.02, R.x1 - 0.8, 2.7, wallZ + 0.08, 0x2f4a5a);
          dm.box(R.x0, 3.2, wallZ - 0.02, R.x1, 3.6, wallZ + 3.4, 0xd9d5c9);
          dm.box(R.x0, 0, wallZ + 3.0, R.x0 + 0.4, 3.2, wallZ + 3.4, 0xd9d5c9);
          dm.box(R.x1 - 0.4, 0, wallZ + 3.0, R.x1, 3.2, wallZ + 3.4, 0xd9d5c9);
          dm.box(R.x0 + 1, 0, wallZ + 0.08, R.x1 - 1, 0.2, wallZ + 1.4, 0xbdb7a8);
        } else {
          const gw = Math.min(w * 0.5, 4.2);
          dm.box(cx - gw / 2, 0.9, wallZ - 0.02, cx + gw / 2, 2.4, wallZ + 0.08, 0x6fa3bd);
          dm.box(cx + gw / 2 + 0.1, 0, wallZ - 0.02, cx + gw / 2 + 1.1, 2.3, wallZ + 0.08, 0x2d3a42);
          dm.box(R.x0 + 0.2, 2.5, wallZ - 0.02, R.x1 - 0.2, 2.75, wallZ + 0.9, 0x6b7178);
        }
      });
    }
    if (dm.isEmpty) return null;
    return new THREE.Mesh(
      dm.build(),
      new THREE.MeshLambertMaterial({ vertexColors: true, clippingPlanes: [plane] }),
    );
  };

  BUILDINGS.forEach((info) => {
    const volumes: VolumeRuntime[] = [];
    const outline = new THREE.Group();
    outline.visible = false;
    const bbox = new THREE.Box3();

    VOLUMES.filter((v) => v.buildingId === info.id).forEach((vol) => {
      const plane = new THREE.Plane(new THREE.Vector3(0, -1, 0), NO_CLIP);
      const style: FacadeStyle = info.id === 'eb' ? 'lattice' : 'plain';
      const texKey = `${info.wall}-${style}`;
      let tex = texCache.get(texKey);
      if (!tex) {
        tex = facadeTexture(info.wall, style, anisoFor(quality));
        texCache.set(texKey, tex);
      }
      const wallMat = new THREE.MeshLambertMaterial({
        map: tex,
        side: THREE.DoubleSide,
        clippingPlanes: [plane],
      });
      const roofMat = new THREE.MeshLambertMaterial({
        color: vol.roof === 'flat' ? 0xb9bec2 : 0xffffff,
        map: vol.roof === 'flat' ? null : roofTex,
        side: THREE.DoubleSide,
        clippingPlanes: [plane],
      });
      const h = vol.storeys * FLOOR_H;
      const g = new THREE.ExtrudeGeometry(shapeFromPoly(vol.poly), { depth: h, bevelEnabled: false });
      g.rotateX(-Math.PI / 2);
      const mesh = new THREE.Mesh(g, [roofMat, wallMat]);
      mesh.userData['buildingId'] = info.id;
      mesh.userData['plane'] = plane;
      buildingsGroup.add(mesh);
      pickables.push(mesh);
      const meshes: THREE.Mesh[] = [mesh];
      const trim = volumeDetails(vol, plane);
      if (trim) buildingsGroup.add(trim);

      const edges = new THREE.LineSegments(
        new THREE.EdgesGeometry(g, 25),
        new THREE.LineBasicMaterial({ color: 0xffb300 }),
      );
      outline.add(edges);

      const box = new THREE.Box3().setFromObject(mesh);
      bbox.union(box);

      if (vol.roof === 'hip') {
        const hg = hipGeometry(box.min.x - 0.6, box.min.z - 0.6, box.max.x + 0.6, box.max.z + 0.6, h);
        const hm = new THREE.Mesh(hg, roofMat);
        hm.userData['buildingId'] = info.id;
        hm.userData['plane'] = plane;
        buildingsGroup.add(hm);
        pickables.push(hm);
        meshes.push(hm);
        outline.add(new THREE.LineSegments(new THREE.EdgesGeometry(hg, 25), new THREE.LineBasicMaterial({ color: 0xffb300 })));
        bbox.max.y = Math.max(bbox.max.y, h + 4.5);
      }
      volumes.push({ vol, plane, meshes });
    });
    buildingsGroup.add(outline);

    const tag = labelSprite([shortName(info.name)], 34, { bg: 'rgba(13,74,55,0.92)', fg: '#ffffff', aspect: 6 });
    const [tx, tz] = px2m(info.labelAt);
    tag.position.set(tx, info.tagHeight * FLOOR_H + 7, tz);
    tagGroup.add(tag);

    buildingMap.set(info.id, { info, volumes, outline, tag, bbox });
  });

  // ------------------------------------------------------------------
  // Court deck + parking undercroft
  // ------------------------------------------------------------------
  const deckGroup = new THREE.Group();
  const undercroft = new THREE.Group();
  scene.add(deckGroup, undercroft);
  {
    const xs = COURT_DECK.map((p) => px2m(p)[0]);
    const zs = COURT_DECK.map((p) => px2m(p)[1]);
    const dx0 = Math.min(...xs);
    const dx1 = Math.max(...xs);
    const dz0 = Math.min(...zs);
    const dz1 = Math.max(...zs);
    const deckY = FLOOR_H;

    const deckMesh = new THREE.Mesh(
      new THREE.BoxGeometry(dx1 - dx0, 0.5, dz1 - dz0),
      new THREE.MeshLambertMaterial({ color: 0xcfd3d6 }),
    );
    deckMesh.position.set((dx0 + dx1) / 2, deckY - 0.25, (dz0 + dz1) / 2);
    deckMesh.userData['buildingId'] = 'court';
    deckGroup.add(deckMesh);
    pickables.push(deckMesh);

    const courtTex = canvasTexture(560, 300, (ctx) => {
      ctx.fillStyle = '#c4713a';
      ctx.fillRect(0, 0, 560, 300);
      ctx.strokeStyle = '#ffffff';
      ctx.lineWidth = 5;
      ctx.strokeRect(10, 10, 540, 280);
      ctx.beginPath();
      ctx.moveTo(280, 10);
      ctx.lineTo(280, 290);
      ctx.stroke();
      ctx.beginPath();
      ctx.arc(280, 150, 42, 0, Math.PI * 2);
      ctx.stroke();
      [10, 550].forEach((x) => {
        const s = x < 280 ? 1 : -1;
        ctx.strokeRect(s > 0 ? x : x - 150, 95, 150, 110);
        ctx.beginPath();
        ctx.arc(x + s * 150, 150, 42, s > 0 ? -Math.PI / 2 : Math.PI / 2, s > 0 ? Math.PI / 2 : -Math.PI / 2);
        ctx.stroke();
        ctx.beginPath();
        ctx.arc(x + s * 230, 150, 120, s > 0 ? -1.0 : Math.PI - 1.0, s > 0 ? 1.0 : Math.PI + 1.0, s < 0);
        ctx.stroke();
      });
    });
    const [px0, pz0] = px2m([COURT_PLAY.x0, COURT_PLAY.y0]);
    const [px1, pz1] = px2m([COURT_PLAY.x1, COURT_PLAY.y1]);
    const court = new THREE.Mesh(
      new THREE.PlaneGeometry(px1 - px0, pz1 - pz0),
      new THREE.MeshLambertMaterial({ map: courtTex }),
    );
    court.rotation.x = -Math.PI / 2;
    court.position.set((px0 + px1) / 2, deckY + 0.03, (pz0 + pz1) / 2);
    deckGroup.add(court);

    const dm = new ColoredMesh();
    // parapet
    const pH = 1.1;
    const pT = 0.25;
    dm.box(dx0, deckY, dz0, dx1, deckY + pH, dz0 + pT, 0xaab0b5);
    dm.box(dx0, deckY, dz1 - pT, dx1, deckY + pH, dz1, 0xaab0b5);
    dm.box(dx0, deckY, dz0, dx0 + pT, deckY + pH, dz1, 0xaab0b5);
    dm.box(dx1 - pT, deckY, dz0, dx1, deckY + pH, dz1, 0xaab0b5);
    // bleachers (north & south, east tier) - stepped boxes
    for (let k = 0; k < 3; k += 1) {
      const step = 0.55 * (k + 1);
      dm.box(px0 - 2, deckY, dz0 + 0.8 + k * 1.1, px1 + 2, deckY + step, dz0 + 1.9 + k * 1.1, 0x8f9aa3);
      dm.box(px0 - 2, deckY, dz1 - 1.9 - k * 1.1, px1 + 2, deckY + step, dz1 - 0.8 - k * 1.1, 0x8f9aa3);
      dm.box(dx1 - 1.9 - k * 1.1, deckY, pz0, dx1 - 0.8 - k * 1.1, deckY + step, pz1, 0x8f9aa3);
    }
    // stage on the west side
    dm.box(dx0 + 0.6, deckY, pz0 + 1, dx0 + 5, deckY + 1.2, pz1 - 1, 0x7a5a3a);
    deckGroup.add(new THREE.Mesh(dm.build(), new THREE.MeshLambertMaterial({ vertexColors: true })));

    // Undercroft: ground parking stripes + columns
    const parkTex = canvasTexture(512, 256, (ctx) => {
      ctx.fillStyle = '#b7b9ba';
      ctx.fillRect(0, 0, 512, 256);
      ctx.strokeStyle = '#ffffff';
      ctx.lineWidth = 3;
      for (let row = 0; row < 2; row += 1) {
        for (let i = 0; i <= 16; i += 1) {
          const x = 16 + i * 30;
          ctx.beginPath();
          ctx.moveTo(x, 20 + row * 120);
          ctx.lineTo(x, 100 + row * 120);
          ctx.stroke();
        }
      }
    });
    const park = new THREE.Mesh(
      new THREE.PlaneGeometry(dx1 - dx0, dz1 - dz0),
      new THREE.MeshLambertMaterial({ map: parkTex }),
    );
    park.rotation.x = -Math.PI / 2;
    park.position.set((dx0 + dx1) / 2, 0.08, (dz0 + dz1) / 2);
    undercroft.add(park);
    const cm = new ColoredMesh();
    for (let cx = 0; cx < 5; cx += 1) {
      for (let cz = 0; cz < 4; cz += 1) {
        const x = dx0 + 2 + (cx * (dx1 - dx0 - 4)) / 4;
        const z = dz0 + 2 + (cz * (dz1 - dz0 - 4)) / 3;
        cm.box(x - 0.35, 0, z - 0.35, x + 0.35, deckY - 0.5, z + 0.35, 0xb4b9bd);
      }
    }
    undercroft.add(new THREE.Mesh(cm.build(), new THREE.MeshLambertMaterial({ vertexColors: true })));

    const courtBox = new THREE.Box3(new THREE.Vector3(dx0, 0, dz0), new THREE.Vector3(dx1, deckY + 3, dz1));
    const courtInfo = BUILDINGS.find((b) => b.id === 'court');
    if (courtInfo) {
      const outline = new THREE.Group();
      outline.visible = false;
      outline.add(
        new THREE.LineSegments(
          new THREE.EdgesGeometry(new THREE.BoxGeometry(dx1 - dx0, deckY + 0.5, dz1 - dz0)),
          new THREE.LineBasicMaterial({ color: 0xffb300 }),
        ),
      );
      outline.position.set((dx0 + dx1) / 2, (deckY + 0.5) / 2, (dz0 + dz1) / 2);
      scene.add(outline);
      const tag = labelSprite([shortName(courtInfo.name)], 34, { bg: 'rgba(13,74,55,0.92)', fg: '#ffffff', aspect: 6 });
      const [tx, tz] = px2m(courtInfo.labelAt);
      tag.position.set(tx, deckY + 7, tz);
      tagGroup.add(tag);
      buildingMap.set('court', { info: courtInfo, volumes: [], outline, tag, bbox: courtBox });
    }
  }

  // ------------------------------------------------------------------
  // Floor view (built on demand, disposed on change)
  // ------------------------------------------------------------------
  let floorView: FloorView | null = null;
  let level: number | null = null;
  let selectedBuilding: string | null = null;
  let selectedRoom: Room | null = null;
  let exploring = false;

  const roomHighlight = new THREE.Mesh(
    new THREE.PlaneGeometry(1, 1),
    new THREE.MeshBasicMaterial({ color: 0xffc400, transparent: true, opacity: 0.55, depthWrite: false }),
  );
  roomHighlight.rotation.x = -Math.PI / 2;
  roomHighlight.visible = false;
  roomHighlight.renderOrder = 3;
  scene.add(roomHighlight);

  // Guide arrow from the chosen gate to the last room picked
  const guide = new RouteGuide();
  scene.add(guide.group);
  let guideRoom: Room | null = null;

  const setGuide = (r: Room | null): void => {
    guideRoom = r;
    const gate = GATES[Number(gateSel.value)];
    const route = r && gate ? computeRoute(gate.at, r) : null;
    guide.set(route?.legs ?? null);
    if (route?.note !== undefined) toast(route.note);
  };

  const roomCenter = (r: Room): [number, number] => {
    const [a, b] = px2m([r.x0, r.y0]);
    const [c, d] = px2m([r.x1, r.y1]);
    return [(a + c) / 2, (b + d) / 2];
  };

  const buildFloor = (lv: number, explore: boolean): FloorView => {
    const group = new THREE.Group();
    const labels = new THREE.Group();
    const floorY = elev(lv) + (lv === 1 ? 0.05 : 0);
    const ceilY = elev(lv) + FLOOR_H - 0.1;
    const levelRooms = ROOMS.filter((r) => r.level === lv);
    const voids = levelRooms.filter((r) => r.kind === 'void');
    const slabMats = new Map<string, THREE.MeshLambertMaterial>();
    const doors = computeDoors(lv);
    const lw = buildWalls(lv, doors, explore ? FULL_WALL_H : PLAN_WALL_H);
    const solids: Aabb[] = [...lw.solids];
    const ceilMat = explore ? new THREE.MeshLambertMaterial({ map: ceilTex, side: THREE.DoubleSide }) : null;

    // Slabs (with holes for open-to-below voids) and, when exploring, ceilings
    VOLUMES.filter((v) => v.storeys >= lv).forEach((vol) => {
      const shape = shapeFromPoly(vol.poly);
      voids.forEach((vr) => {
        const c: Pt = [(vr.x0 + vr.x1) / 2, (vr.y0 + vr.y1) / 2];
        if (!pointInPoly(c, vol.poly)) return;
        const [a, b] = px2m([vr.x0, vr.y0]);
        const [cc, d] = px2m([vr.x1, vr.y1]);
        const hole = new THREE.Path();
        hole.moveTo(a, -b);
        hole.lineTo(cc, -b);
        hole.lineTo(cc, -d);
        hole.lineTo(a, -d);
        hole.closePath();
        shape.holes.push(hole);
      });
      const g = new THREE.ExtrudeGeometry(shape, { depth: 0.3, bevelEnabled: false });
      g.rotateX(-Math.PI / 2);
      g.translate(0, floorY - 0.3, 0);
      const mat = new THREE.MeshLambertMaterial({ color: 0xe9e6dc });
      slabMats.set(vol.buildingId + ':' + vol.id, mat);
      group.add(new THREE.Mesh(g, mat));
      if (ceilMat) group.add(new THREE.Mesh(flatGeometry(vol.poly, ceilY), ceilMat));
    });

    // Room floors (pickable quads) and walls (merged, with door gaps)
    const floors = new ColoredMesh();
    const walls = new ColoredMesh();
    const quadRooms: Room[] = [];
    levelRooms.forEach((r) => {
      if (r.kind === 'void') return;
      const R = roomRect(r);
      floors.rectUp(R.x0, R.z0, R.x1, R.z1, floorY + 0.05, roomFloorColor(r, explore));
      quadRooms.push(r);
    });
    lw.segs.forEach((sg) => {
      const y0 = floorY + sg.y0;
      const y1 = floorY + sg.y1;
      if (sg.side === 'rail') {
        walls.box(sg.x0, y0, sg.z0, sg.x1, y1, sg.z1, 0xc0392b);
        return;
      }
      if (!explore) {
        walls.box(sg.x0, y0, sg.z0, sg.x1, y1, sg.z1, 0x59616b);
        return;
      }
      const outer = 0xb9d8c4; // corridor-side wall colour (mint green in the photos)
      const faces =
        sg.side === 'N' ? { nz: outer } : sg.side === 'S' ? { pz: outer } : sg.side === 'W' ? { nx: outer } : { px: outer };
      walls.box(sg.x0, y0, sg.z0, sg.x1, y1, sg.z1, 0xeadfbd, faces);
    });

    const plates = new THREE.Group();
    if (explore) {
      const frame = 0x5d646b;
      const j = 0.07;
      const t = WALL_THICK;
      levelRooms.forEach((r) => {
        const ds = doors.get(r.uid);
        if (!ds) return;
        const R = roomRect(r);
        ds.forEach((d, idx) => {
          if (d.side === 'N' || d.side === 'S') {
            const z0 = d.side === 'N' ? R.z0 : R.z1 - t;
            walls.box(d.a - j, floorY, z0, d.a, floorY + DOOR_H, z0 + t, frame);
            walls.box(d.b, floorY, z0, d.b + j, floorY + DOOR_H, z0 + t, frame);
            walls.box(d.a - j, floorY + DOOR_H, z0, d.b + j, floorY + DOOR_H + 0.06, z0 + t, frame);
          } else {
            const x0 = d.side === 'W' ? R.x0 : R.x1 - t;
            walls.box(x0, floorY, d.a - j, x0 + t, floorY + DOOR_H, d.a, frame);
            walls.box(x0, floorY, d.b, x0 + t, floorY + DOOR_H, d.b + j, frame);
            walls.box(x0, floorY + DOOR_H, d.a - j, x0 + t, floorY + DOOR_H + 0.06, d.b + j, frame);
          }
          if (idx > 0 || r.kind === 'circulation' || r.kind === 'void') return;
          const mid = (d.a + d.b) / 2;
          const text = r.code ?? r.name;
          const sp = labelSprite([text], 1.7, {
            bg: r.code !== undefined ? '#f2c230' : '#ffffff',
            fg: '#1d2a26',
            aspect: 3,
            depth: true,
          });
          const off = 0.08;
          const py = floorY + 2.45;
          if (d.side === 'N') sp.position.set(mid, py, R.z0 - off);
          else if (d.side === 'S') sp.position.set(mid, py, R.z1 + off);
          else if (d.side === 'W') sp.position.set(R.x0 - off, py, mid);
          else sp.position.set(R.x1 + off, py, mid);
          plates.add(sp);
        });
      });
    }

    // Furniture + stairs (explore only)
    if (explore) {
      const fm = new ColoredMesh();
      const lm = new ColoredMesh();
      levelRooms.forEach((r) => {
        if (r.kind === 'void') return;
        layoutRoom(r, doors.get(r.uid) ?? []).forEach((it) => addFurniture(it, floorY, ceilY, fm, lm));
        if (r.kind === 'stair') solids.push(addStairs(fm, r, floorY));
      });
      if (!fm.isEmpty) group.add(new THREE.Mesh(fm.build(), new THREE.MeshLambertMaterial({ vertexColors: true })));
      if (!lm.isEmpty) group.add(new THREE.Mesh(lm.build(), new THREE.MeshBasicMaterial({ vertexColors: true })));
      group.add(plates);
    }

    let roomMesh: THREE.Mesh | null = null;
    if (!floors.isEmpty) {
      roomMesh = new THREE.Mesh(floors.build(), new THREE.MeshLambertMaterial({ vertexColors: true }));
      group.add(roomMesh);
    }
    if (!walls.isEmpty) {
      group.add(new THREE.Mesh(walls.build(), new THREE.MeshLambertMaterial({ vertexColors: true })));
    }

    // Plan-view labels
    if (!explore) {
      levelRooms.forEach((r) => {
        const R = roomRect(r);
        const w = R.x1 - R.x0;
        const d = R.z1 - R.z0;
        if (Math.min(w, d) < 3.4) return;
        const lines = r.code !== undefined ? [r.code, r.name] : [r.name];
        const isVoid = r.kind === 'void';
        const s = labelSprite(lines, Math.max(4.5, Math.min(w * 0.96, 10)), {
          bg: isVoid ? 'rgba(192,57,43,0.88)' : 'rgba(255,255,255,0.86)',
          fg: isVoid ? '#ffffff' : '#25312c',
          accent: isVoid ? '#ffffff' : '#0d4a37',
          aspect: 2,
        });
        s.position.set((R.x0 + R.x1) / 2, floorY + 1.4, (R.z0 + R.z1) / 2);
        labels.add(s);
      });
    }
    labels.visible = labelsChk.checked;
    group.add(labels);

    return { level: lv, group, roomMesh, quadRooms, slabMats, labels, solids, voidBoxes: levelVoids(lv), doors };
  };

  const clearFloor = (): void => {
    if (!floorView) return;
    scene.remove(floorView.group);
    disposeObject(floorView.group);
    floorView = null;
  };

  // ------------------------------------------------------------------
  // Camera helpers
  // ------------------------------------------------------------------
  const flyTo = (target: THREE.Vector3, pos: THREE.Vector3, dur = 750): void => {
    anim = {
      t0: performance.now(),
      dur,
      fromPos: camera.position.clone(),
      toPos: pos,
      fromTarget: controls.target.clone(),
      toTarget: target,
    };
    needsRender = true;
  };

  const frameBox = (box: THREE.Box3, elevDeg: number, pad = 1.05): void => {
    const c = box.getCenter(new THREE.Vector3());
    const size = box.getSize(new THREE.Vector3());
    const radius = Math.max(Math.hypot(size.x, size.z) * 0.5, 14);
    const vFov = (camera.fov * Math.PI) / 180;
    const hFov = 2 * Math.atan(Math.tan(vFov / 2) * camera.aspect);
    const dist = Math.min(500, (radius * pad) / Math.sin(Math.min(vFov, hFov) / 2));
    const el = (elevDeg * Math.PI) / 180;
    const pos = new THREE.Vector3(c.x, c.y + Math.sin(el) * dist, c.z + Math.cos(el) * dist);
    flyTo(c, pos);
  };

  const campusBox = (): THREE.Box3 => {
    const b = new THREE.Box3();
    buildingMap.forEach((rt) => b.union(rt.bbox));
    return b;
  };

  const levelBox = (lv: number): THREE.Box3 => {
    const b = new THREE.Box3();
    VOLUMES.filter((v) => v.storeys >= lv).forEach((v) => {
      v.poly.forEach((p) => {
        const [x, z] = px2m(p);
        b.expandByPoint(new THREE.Vector3(x, elev(lv), z));
      });
    });
    return b;
  };

  const goHome = (): void => {
    frameBox(campusBox(), 50, 0.82);
  };

  // ------------------------------------------------------------------
  // State transitions
  // ------------------------------------------------------------------
  const applyClipping = (): void => {
    buildingMap.forEach((rt) => {
      rt.volumes.forEach((vr) => {
        vr.plane.constant = level !== null && vr.vol.storeys >= level ? level * FLOOR_H - 0.05 : NO_CLIP;
      });
    });
  };

  const refreshHighlights = (): void => {
    buildingMap.forEach((rt, id) => {
      rt.outline.visible = id === selectedBuilding && level === null;
      rt.tag.visible = level === null || id === selectedBuilding;
    });
    tagGroup.visible = labelsChk.checked && level === null;
    gateLabels.visible = labelsChk.checked && level === null;
    if (floorView) {
      floorView.labels.visible = labelsChk.checked;
      floorView.slabMats.forEach((mat, key) => {
        const bid = key.split(':')[0];
        mat.color.setHex(bid === selectedBuilding ? 0xfff0b8 : 0xe9e6dc);
      });
    }
    if (selectedRoom && level === selectedRoom.level && !exploring) {
      const [cx, cz] = roomCenter(selectedRoom);
      const [a, b] = px2m([selectedRoom.x0, selectedRoom.y0]);
      const [c, d] = px2m([selectedRoom.x1, selectedRoom.y1]);
      roomHighlight.scale.set(Math.abs(c - a), Math.abs(d - b), 1);
      const fy = elev(selectedRoom.level) + (selectedRoom.level === 1 ? 0.05 : 0);
      roomHighlight.position.set(cx, fy + 0.2, cz);
      roomHighlight.visible = true;
    } else {
      roomHighlight.visible = false;
    }
    guide.show(level, exploring);
    needsRender = true;
  };

  const renderFloorChips = (): void => {
    floorsGrid.replaceChildren();
    const mk = (label: string, lv: number | null): void => {
      const b = el('button', 'sn-chip' + (lv === level ? ' on' : ''), label);
      b.addEventListener('click', () => {
        if (exploring) exitExplore();
        setLevel(lv, true);
      });
      floorsGrid.appendChild(b);
    };
    mk('Campus', null);
    FLOORS.forEach((f) => mk(f.level === 1 ? 'Ground' : `Floor ${f.level}`, f.level));
    const meta = FLOORS.find((f) => f.level === level);
    floorCov.textContent =
      meta !== undefined
        ? `${meta.name}: ${meta.coverage}`
        : 'Campus overview. Pick a floor to see the digitised floor plan with room labels.';
  };

  const renderList = (): void => {
    list.replaceChildren();
    BUILDINGS.forEach((b) => {
      const btn = el('button', 'sn-item' + (b.id === selectedBuilding ? ' on' : ''));
      btn.append(document.createTextNode(shortName(b.name)));
      btn.append(el('small', undefined, b.storeysLabel));
      btn.addEventListener('click', () => selectBuilding(b.id, true));
      list.appendChild(btn);
    });
  };

  const roomButton = (r: Room): HTMLButtonElement => {
    const b = el('button', undefined, `${r.code !== undefined ? r.code + ' - ' : ''}${r.name}`);
    b.addEventListener('click', () => selectRoom(r, true));
    return b;
  };

  const renderInfo = (): void => {
    info.replaceChildren();
    const close = el('button', 'sn-x', '×');
    close.setAttribute('aria-label', 'Clear selection');
    close.addEventListener('click', () => {
      setGuide(null);
      selectedRoom = null;
      selectedBuilding = null;
      refreshHighlights();
      renderInfo();
      renderList();
    });
    if (selectedRoom) {
      const r = selectedRoom;
      const b = buildingMap.get(r.buildingId);
      info.append(close, el('h3', undefined, r.code !== undefined ? `${r.code} - ${r.name}` : r.name));
      info.append(el('p', undefined, `${FLOORS.find((f) => f.level === r.level)?.name ?? ''} · ${b ? shortName(b.info.name) : ''}`));
      const tags = el('div');
      tags.append(el('span', 'sn-tag', KIND_LABEL[r.kind]));
      tags.append(el('span', r.src === 'read' ? 'sn-tag' : 'sn-tag warn', SRC_LABEL[r.src] ?? r.src));
      info.append(tags);
      if (r.note !== undefined) info.append(el('p', undefined, r.note));
      info.append(el('p', undefined, 'Position and size are approximate (proportional, from a photographed plan).'));
      const walk = el('button', 'sn-act dark', 'Walk inside this room');
      walk.addEventListener('click', () => enterExplore(r.level, r));
      info.append(walk);
      return;
    }
    if (selectedBuilding) {
      const b = buildingMap.get(selectedBuilding);
      if (b) {
        info.append(close, el('h3', undefined, b.info.name));
        const tags = el('div');
        tags.append(el('span', 'sn-tag', b.info.storeysLabel));
        tags.append(
          el('span', b.info.confidence === 'read' ? 'sn-tag' : 'sn-tag warn', b.info.confidence === 'read' ? 'Layout read from plans' : 'Footprint approximate'),
        );
        info.append(tags, el('p', undefined, b.info.description));
        if (b.info.note !== undefined) info.append(el('p', undefined, b.info.note));
        const rs = ROOMS.filter((r) => r.buildingId === b.info.id && r.kind !== 'void' && r.kind !== 'circulation' && r.kind !== 'unknown');
        if (rs.length > 0) {
          info.append(el('p', undefined, `Mapped rooms (${rs.length}) - click to locate:`));
          const box = el('div', 'sn-rooms');
          let lastLv = 0;
          rs.sort((a, c) => a.level - c.level).forEach((r) => {
            if (r.level !== lastLv) {
              lastLv = r.level;
              box.append(el('strong', undefined, FLOORS.find((f) => f.level === r.level)?.name ?? ''));
            }
            box.append(roomButton(r));
          });
          info.append(box);
        }
        return;
      }
    }
    info.append(el('h3', undefined, 'Welcome'));
    info.append(
      el('p', undefined, 'Click any building to inspect it, pick a floor on the left to explore indoors, or search for a room such as "EB 301".'),
    );
    info.append(
      el(
        'p',
        undefined,
        'Built from photographed architectural plans. Where a room tag was unreadable it is marked as inferred or approximate.',
      ),
    );
  };

  const setLevel = (lv: number | null, fly: boolean): void => {
    level = lv;
    clearFloor();
    applyClipping();
    deckGroup.visible = lv === null || lv >= 2;
    if (lv !== null) {
      floorView = buildFloor(lv, exploring);
      scene.add(floorView.group);
    }
    if (selectedRoom && selectedRoom.level !== lv) selectedRoom = null;
    refreshHighlights();
    renderFloorChips();
    renderInfo();
    if (fly) {
      if (lv === null) {
        const sb = selectedBuilding ? buildingMap.get(selectedBuilding) : undefined;
        if (sb) frameBox(sb.bbox, 45, 1.5);
        else goHome();
      } else {
        const L: number = lv;
        const sb = selectedBuilding ? buildingMap.get(selectedBuilding) : undefined;
        if (sb && sb.volumes.some((v) => v.vol.storeys >= L)) {
          frameBox(levelBoxFor(sb, L), 62, 1.15);
        } else {
          frameBox(levelBox(L), 62, 0.95);
        }
      }
    }
  };

  const selectBuilding = (id: string | null, fly: boolean): void => {
    if (exploring) exitExplore();
    setGuide(null);
    selectedBuilding = id;
    selectedRoom = null;
    refreshHighlights();
    renderInfo();
    renderList();
    if (!fly || id === null) return;
    const rt = buildingMap.get(id);
    if (!rt) return;
    const cur: number | null = level;
    if (cur !== null && !rt.volumes.some((v) => v.vol.storeys >= cur)) {
      setLevel(null, false);
      frameBox(rt.bbox, 45, 1.5);
    } else if (cur === null) {
      frameBox(rt.bbox, 45, 1.5);
    } else {
      frameBox(levelBoxFor(rt, cur), 62, 1.15);
    }
  };

  const levelBoxFor = (rt: BuildingRuntime, lv: number): THREE.Box3 => {
    const bb = new THREE.Box3();
    rt.volumes
      .filter((v) => v.vol.storeys >= lv)
      .forEach((v) =>
        v.vol.poly.forEach((p) => {
          const [x, z] = px2m(p);
          bb.expandByPoint(new THREE.Vector3(x, elev(lv), z));
        }),
      );
    return bb;
  };

  const selectRoom = (r: Room, fly: boolean): void => {
    if (exploring) exitExplore();
    selectedBuilding = r.buildingId;
    if (level !== r.level) setLevel(r.level, false);
    selectedRoom = r;
    setGuide(r);
    refreshHighlights();
    renderInfo();
    renderList();
    if (fly && !guide.box.isEmpty()) {
      frameBox(guide.box, 62, 1.1);
    } else if (fly) {
      const [cx, cz] = roomCenter(r);
      const y = elev(r.level);
      const target = new THREE.Vector3(cx, y, cz);
      const el2 = (66 * Math.PI) / 180;
      const dist = 36;
      flyTo(target, new THREE.Vector3(cx, y + Math.sin(el2) * dist, cz + Math.cos(el2) * dist));
    }
  };

  // ------------------------------------------------------------------
  // Explore mode: first-person walk-through of one floor
  // ------------------------------------------------------------------
  const keys = new Set<string>();
  const padState = { f: false, b: false, l: false, r: false };
  let exLevel = 1;
  let exX = 0;
  let exZ = 0;
  let exYaw = 0;
  let exPitch = 0;
  let exSaved: { pos: THREE.Vector3; target: THREE.Vector3; fov: number; near: number; far: number } | null = null;
  let exRoomUid = '';
  let exHudT = 1;
  let lookId = -1;
  let lookX = 0;
  let lookY = 0;
  let lastNow = 0;
  let slowFrames = 0;
  let miniScale = 1;
  let miniOx = 0;
  let miniOz = 0;
  const miniBase = document.createElement('canvas');
  miniBase.width = 200;
  miniBase.height = 200;
  const miniCtx = mini.getContext('2d');

  const levelName = (lv: number): string => FLOORS.find((f) => f.level === lv)?.name ?? `Level ${lv}`;

  const drawMiniBase = (lv: number): void => {
    const c = miniBase.getContext('2d');
    if (!c) return;
    c.fillStyle = 'rgba(255,255,255,0.95)';
    c.fillRect(0, 0, 200, 200);
    const vols = VOLUMES.filter((v) => v.storeys >= lv);
    let minX = Infinity;
    let maxX = -Infinity;
    let minZ = Infinity;
    let maxZ = -Infinity;
    vols.forEach((v) =>
      v.poly.forEach((p) => {
        const [x, z] = px2m(p);
        minX = Math.min(minX, x);
        maxX = Math.max(maxX, x);
        minZ = Math.min(minZ, z);
        maxZ = Math.max(maxZ, z);
      }),
    );
    const w = Math.max(1, maxX - minX);
    const d = Math.max(1, maxZ - minZ);
    miniScale = Math.min(184 / w, 184 / d);
    miniOx = minX - (200 / miniScale - w) / 2;
    miniOz = minZ - (200 / miniScale - d) / 2;
    const mx = (x: number): number => (x - miniOx) * miniScale;
    const mz = (z: number): number => (z - miniOz) * miniScale;
    c.fillStyle = '#e4dfd2';
    vols.forEach((v) => {
      c.beginPath();
      v.poly.forEach((p, i) => {
        const [x, z] = px2m(p);
        if (i === 0) c.moveTo(mx(x), mz(z));
        else c.lineTo(mx(x), mz(z));
      });
      c.closePath();
      c.fill();
    });
    ROOMS.filter((r) => r.level === lv).forEach((r) => {
      const R = roomRect(r);
      const rw = (R.x1 - R.x0) * miniScale;
      const rh = (R.z1 - R.z0) * miniScale;
      if (r.kind === 'void') {
        c.strokeStyle = '#c0392b';
        c.lineWidth = 1.5;
        c.strokeRect(mx(R.x0), mz(R.z0), rw, rh);
      } else {
        c.fillStyle = hex(roomFloorColor(r, false));
        c.fillRect(mx(R.x0), mz(R.z0), rw, rh);
        c.strokeStyle = '#59616b';
        c.lineWidth = 0.6;
        c.strokeRect(mx(R.x0), mz(R.z0), rw, rh);
      }
    });
  };

  const drawMini = (): void => {
    if (!miniCtx) return;
    miniCtx.drawImage(miniBase, 0, 0);
    const px = (exX - miniOx) * miniScale;
    const pz = (exZ - miniOz) * miniScale;
    const dx = -Math.sin(exYaw);
    const dz = -Math.cos(exYaw);
    miniCtx.fillStyle = '#d6322b';
    miniCtx.beginPath();
    miniCtx.moveTo(px + dx * 9, pz + dz * 9);
    miniCtx.lineTo(px - dx * 4 - dz * 5, pz - dz * 4 + dx * 5);
    miniCtx.lineTo(px - dx * 4 + dz * 5, pz - dz * 4 - dx * 5);
    miniCtx.closePath();
    miniCtx.fill();
  };

  const applyExploreCamera = (): void => {
    const y = elev(exLevel) + (exLevel === 1 ? 0.05 : 0) + EYE_H;
    camera.position.set(exX, y, exZ);
    camera.rotation.set(exPitch, exYaw, 0);
    needsRender = true;
  };

  const refreshHud = (): void => {
    const room = roomAt(exLevel, exX, exZ);
    const uid = room ? room.uid : '';
    if (uid !== exRoomUid) {
      exRoomUid = uid;
      const name = room ? `${room.code !== undefined ? room.code + ' ' : ''}${room.name}` : 'Open floor';
      hudTitle.textContent = `${levelName(exLevel)} · ${name}`;
    }
    const ns = nearStair(exLevel, exX, exZ, 3.5);
    btnUp.disabled = !(ns !== null && ROOMS.some((r) => r.level === exLevel + 1 && r.kind === 'stair'));
    btnDown.disabled = !(ns !== null && exLevel > 1 && ROOMS.some((r) => r.level === exLevel - 1 && r.kind === 'stair'));
  };

  const enterExplore = (lvIn: number | null, room: Room | null): void => {
    if (exploring) return;
    let lv: number;
    let target: Room | null = room;
    if (lvIn !== null) {
      lv = lvIn;
    } else if (room) {
      lv = room.level;
    } else {
      const eb = ROOMS.find((r) => r.code === 'EB 301');
      lv = eb ? eb.level : 3;
      target = eb ?? null;
    }
    exSaved = {
      pos: camera.position.clone(),
      target: controls.target.clone(),
      fov: camera.fov,
      near: camera.near,
      far: camera.far,
    };
    exploring = true;
    if (target && target !== guideRoom) setGuide(target);
    anim = null;
    controls.enabled = false;
    camera.fov = 72;
    camera.near = 0.1;
    camera.far = 900;
    camera.rotation.order = 'YXZ';
    camera.updateProjectionMatrix();
    hemi.intensity = 1.05;
    sun.intensity = 0.3;
    root.classList.add('sn-exploring');
    hud.style.display = 'flex';
    mini.style.display = 'block';
    btnExplore.textContent = 'Exit explore';
    setLevel(lv, false);
    exLevel = lv;
    const fv = floorView;
    if (fv) {
      const sp = spawnFor(lv, target !== null && target.level === lv ? target : null, fv.doors, fv.solids);
      exX = sp[0];
      exZ = sp[1];
      exYaw = sp[2];
    }
    exPitch = 0;
    exRoomUid = '\u0000';
    drawMiniBase(lv);
    applyExploreCamera();
    refreshHud();
    drawMini();
  };

  const exitExplore = (): void => {
    if (!exploring) return;
    exploring = false;
    keys.clear();
    padState.f = false;
    padState.b = false;
    padState.l = false;
    padState.r = false;
    root.classList.remove('sn-exploring');
    hud.style.display = 'none';
    mini.style.display = 'none';
    btnExplore.textContent = 'Explore interior';
    controls.enabled = true;
    camera.rotation.order = 'XYZ';
    if (exSaved) {
      camera.fov = exSaved.fov;
      camera.near = exSaved.near;
      camera.far = exSaved.far;
      camera.position.copy(exSaved.pos);
      controls.target.copy(exSaved.target);
    }
    camera.updateProjectionMatrix();
    hemi.intensity = 0.95;
    sun.intensity = 0.75;
    setLevel(level, true);
  };

  const exploreStairs = (dir: 1 | -1): void => {
    if (!exploring) return;
    const next = exLevel + dir;
    const stairs = ROOMS.filter((r) => r.level === next && r.kind === 'stair');
    if (stairs.length === 0 || nearStair(exLevel, exX, exZ, 3.5) === null) return;
    let best: Room = stairs[0] as Room;
    let bd = Infinity;
    for (const r of stairs) {
      const R = roomRect(r);
      const d = Math.hypot((R.x0 + R.x1) / 2 - exX, (R.z0 + R.z1) / 2 - exZ);
      if (d < bd) {
        bd = d;
        best = r;
      }
    }
    exLevel = next;
    setLevel(next, false);
    const fv = floorView;
    if (!fv) return;
    const out = spawnOutside(next, best, fv.doors, fv.solids) ?? spawnFor(next, null, fv.doors, fv.solids);
    exX = out[0];
    exZ = out[1];
    exYaw = out[2];
    exPitch = 0;
    exRoomUid = '\u0000';
    drawMiniBase(next);
    applyExploreCamera();
    refreshHud();
    drawMini();
  };

  const updateExplore = (now: number): void => {
    const fv = floorView;
    if (!fv) return;
    const dt = Math.min(0.06, Math.max(0, (now - lastNow) / 1000));
    const turn = (keys.has('arrowleft') ? 1 : 0) - (keys.has('arrowright') ? 1 : 0);
    exYaw += turn * 1.9 * dt;
    const fwd =
      (keys.has('w') || keys.has('arrowup') || padState.f ? 1 : 0) -
      (keys.has('s') || keys.has('arrowdown') || padState.b ? 1 : 0);
    const str = (keys.has('d') || padState.r ? 1 : 0) - (keys.has('a') || padState.l ? 1 : 0);
    if (fwd !== 0 || str !== 0) {
      const speed = (keys.has('shift') ? 5.0 : 2.4) * dt;
      const len = Math.hypot(fwd, str);
      const fxv = -Math.sin(exYaw);
      const fzv = -Math.cos(exYaw);
      const rxv = Math.cos(exYaw);
      const rzv = -Math.sin(exYaw);
      const dx = ((fxv * fwd + rxv * str) / len) * speed;
      const dz = ((fzv * fwd + rzv * str) / len) * speed;
      [exX, exZ] = tryMove(exLevel, exX, exZ, dx, dz, fv.solids, fv.voidBoxes);
    }
    applyExploreCamera();
    exHudT += dt;
    if (exHudT > 0.12) {
      exHudT = 0;
      refreshHud();
      drawMini();
    }
  };

  const exploreKey = (ke: KeyboardEvent, down: boolean): void => {
    const k = ke.key.toLowerCase();
    if (!down) {
      keys.delete(k);
      return;
    }
    if (k === 'escape') {
      exitExplore();
      return;
    }
    if (document.activeElement === searchInput) return;
    if (k === 'e') exploreStairs(1);
    if (k === 'q') exploreStairs(-1);
    if (['w', 'a', 's', 'd', 'arrowup', 'arrowdown', 'arrowleft', 'arrowright', 'shift'].includes(k)) {
      keys.add(k);
      ke.preventDefault();
    }
  };

  const toast = (msg: string): void => {
    const t = el('div', 'sn-toast', msg);
    view.append(t);
    const id = window.setTimeout(() => t.remove(), 4500);
    cleanups.push(() => {
      window.clearTimeout(id);
      t.remove();
    });
  };

  listen(btnExplore, 'click', () => {
    if (exploring) exitExplore();
    else enterExplore(level, selectedRoom);
  });
  listen(btnExit, 'click', () => exitExplore());
  listen(btnUp, 'click', () => exploreStairs(1));
  listen(btnDown, 'click', () => exploreStairs(-1));
  padBtns.forEach(({ b, k }) => {
    const on = (e: Event): void => {
      e.preventDefault();
      padState[k] = true;
    };
    const off = (): void => {
      padState[k] = false;
    };
    listen(b, 'pointerdown', on);
    listen(b, 'pointerup', off);
    listen(b, 'pointerleave', off);
    listen(b, 'pointercancel', off);
  });

  // ------------------------------------------------------------------
  // Search
  // ------------------------------------------------------------------
  interface SearchItem {
    hay: string;
    compact: string;
    title: string;
    sub: string;
    run: () => void;
  }
  const items: SearchItem[] = [];
  BUILDINGS.forEach((b) => {
    const hay = `${b.name} ${b.description}`.toLowerCase();
    items.push({
      hay,
      compact: norm(hay),
      title: b.name,
      sub: `Building · ${b.storeysLabel}`,
      run: () => selectBuilding(b.id, true),
    });
  });
  ROOMS.forEach((r) => {
    if (r.kind === 'void' || r.kind === 'circulation') return;
    const bn = BUILDINGS.find((b) => b.id === r.buildingId)?.name ?? '';
    const lvName = FLOORS.find((f) => f.level === r.level)?.name ?? '';
    const hay = `${r.code ?? ''} ${r.name} ${bn} ${lvName}`.toLowerCase();
    items.push({
      hay,
      compact: norm(hay),
      title: r.code !== undefined ? `${r.code} - ${r.name}` : r.name,
      sub: `${lvName} · ${shortName(bn)}`,
      run: () => selectRoom(r, true),
    });
  });

  const closeResults = (): void => {
    results.classList.remove('open');
    results.replaceChildren();
  };

  const runSearch = (): void => {
    const q = searchInput.value.trim().toLowerCase();
    results.replaceChildren();
    if (q.length < 2) {
      results.classList.remove('open');
      return;
    }
    const nq = norm(q);
    const tokens = q.split(/\s+/).filter((t) => t.length > 0);
    const hits = items
      .filter((it) => it.compact.includes(nq) || tokens.every((t) => it.hay.includes(t)))
      // rooms before buildings, so Enter goes to the exact room and draws the arrow
      .sort((a, b) => Number(a.sub.startsWith('Building')) - Number(b.sub.startsWith('Building')))
      .slice(0, 8);
    if (hits.length === 0) {
      const li = el('li');
      li.append(el('small', undefined, 'No matching room or building'));
      results.append(li);
    }
    hits.forEach((h) => {
      const li = el('li');
      const b = el('button');
      b.append(document.createTextNode(h.title), el('small', undefined, h.sub));
      b.addEventListener('click', () => {
        h.run();
        closeResults();
        searchInput.blur();
        side.classList.remove('open');
      });
      li.append(b);
      results.append(li);
    });
    results.classList.add('open');
  };

  listen(searchInput, 'input', runSearch);
  listen(searchInput, 'keydown', (e) => {
    if ((e as KeyboardEvent).key === 'Enter') {
      const first = results.querySelector('button');
      if (first) (first as HTMLButtonElement).click();
    }
  });
  listen(document, 'pointerdown', (e) => {
    if (!searchWrap.contains(e.target as Node)) closeResults();
  });
  listen(document, 'keydown', (e) => {
    const ke = e as KeyboardEvent;
    if (exploring) {
      exploreKey(ke, true);
      return;
    }
    if (ke.key === 'Escape' && document.activeElement !== searchInput) {
      setGuide(null);
      selectedRoom = null;
      selectedBuilding = null;
      refreshHighlights();
      renderInfo();
      renderList();
    }
  });
  listen(document, 'keyup', (e) => {
    keys.delete((e as KeyboardEvent).key.toLowerCase());
  });
  listen(window, 'blur', () => {
    keys.clear();
  });

  // ------------------------------------------------------------------
  // Buttons & picking
  // ------------------------------------------------------------------
  listen(btnReset, 'click', () => {
    if (exploring) exitExplore();
    setGuide(null);
    selectedRoom = null;
    selectedBuilding = null;
    setLevel(null, false);
    renderList();
    goHome();
  });
  listen(btnEb, 'click', () => {
    const r = ROOMS.find((x) => x.code === 'EB 301');
    if (r) selectRoom(r, true);
  });
  listen(menuBtn, 'click', () => side.classList.toggle('open'));
  listen(labelsChk, 'change', () => refreshHighlights());
  listen(gateSel, 'change', () => {
    setGuide(guideRoom);
    refreshHighlights();
  });

  const raycaster = new THREE.Raycaster();
  const ndc = new THREE.Vector2();
  let downX = 0;
  let downY = 0;
  const dom = renderer.domElement;

  listen(dom, 'pointerdown', (e) => {
    const pe = e as PointerEvent;
    downX = pe.clientX;
    downY = pe.clientY;
    if (exploring) {
      lookId = pe.pointerId;
      lookX = pe.clientX;
      lookY = pe.clientY;
      dom.setPointerCapture(pe.pointerId);
    }
  });
  listen(dom, 'pointermove', (e) => {
    const pe = e as PointerEvent;
    if (!exploring || pe.pointerId !== lookId) return;
    exYaw -= (pe.clientX - lookX) * 0.0042;
    exPitch = Math.max(-1.25, Math.min(1.25, exPitch - (pe.clientY - lookY) * 0.0042));
    lookX = pe.clientX;
    lookY = pe.clientY;
    needsRender = true;
  });
  listen(dom, 'pointercancel', () => {
    lookId = -1;
  });
  listen(dom, 'pointerup', (e) => {
    const pe = e as PointerEvent;
    if (exploring) {
      lookId = -1;
      return;
    }
    if (Math.hypot(pe.clientX - downX, pe.clientY - downY) > 5) return;
    const rect = dom.getBoundingClientRect();
    ndc.set(((pe.clientX - rect.left) / rect.width) * 2 - 1, -((pe.clientY - rect.top) / rect.height) * 2 + 1);
    raycaster.setFromCamera(ndc, camera);

    if (floorView?.roomMesh) {
      const hit = raycaster.intersectObject(floorView.roomMesh, false)[0];
      if (hit && hit.faceIndex !== undefined && hit.faceIndex !== null) {
        const room = floorView.quadRooms[hit.faceIndex >> 1];
        if (room) {
          selectRoom(room, false);
          return;
        }
      }
    }
    const hits = raycaster.intersectObjects(pickables, false);
    for (const h of hits) {
      const plane = h.object.userData['plane'] as THREE.Plane | undefined;
      if (plane && plane.constant < NO_CLIP && h.point.y > plane.constant) continue;
      const id = h.object.userData['buildingId'] as string | undefined;
      if (id !== undefined) {
        selectBuilding(id, false);
        return;
      }
    }
    selectBuilding(null, false);
  });

  // ------------------------------------------------------------------
  // Resize + render loop
  // ------------------------------------------------------------------
  const resize = (): void => {
    const w = Math.max(1, view.clientWidth);
    const h = Math.max(1, view.clientHeight);
    renderer.setSize(w, h);
    camera.aspect = w / h;
    camera.updateProjectionMatrix();
    needsRender = true;
  };
  const applyQuality = (q: Quality): void => {
    quality = q;
    const dpr = window.devicePixelRatio || 1;
    renderer.setPixelRatio(q === 'fast' ? Math.min(dpr, 1) : q === 'smooth' ? Math.max(1.5, Math.min(dpr, 2)) : 2);
    const a = anisoFor(q);
    const all: THREE.Texture[] = [roofTex, ceilTex];
    texCache.forEach((t) => all.push(t));
    all.forEach((t) => {
      t.anisotropy = a;
      t.needsUpdate = true;
    });
    resize();
  };
  listen(qSel, 'change', () => {
    const v = qSel.value;
    if (v === 'fast' || v === 'smooth' || v === 'ultra') applyQuality(v);
  });
  const ro = new ResizeObserver(resize);
  ro.observe(view);
  cleanups.push(() => ro.disconnect());

  let raf = 0;
  const ease = (t: number): number => (t < 0.5 ? 2 * t * t : 1 - Math.pow(-2 * t + 2, 2) / 2);
  const clampMin = new THREE.Vector3(-150, 0, -170);
  const clampMax = new THREE.Vector3(150, 60, 140);

  const tick = (now: number): void => {
    raf = requestAnimationFrame(tick);
    const frameMs = lastNow > 0 ? now - lastNow : 0;
    if (anim) {
      const k = Math.min(1, (now - anim.t0) / anim.dur);
      const e = ease(k);
      camera.position.lerpVectors(anim.fromPos, anim.toPos, e);
      controls.target.lerpVectors(anim.fromTarget, anim.toTarget, e);
      if (k >= 1) anim = null;
      needsRender = true;
    }
    if (exploring) {
      updateExplore(now);
    } else {
      controls.target.clamp(clampMin, clampMax);
      controls.update();
    }
    // Auto-fallback: if movement is choppy, drop to Fast graphics once
    if ((exploring || anim !== null) && frameMs > 0 && frameMs < 400) {
      slowFrames = frameMs > 50 ? slowFrames + 1 : Math.max(0, slowFrames - 1);
      if (slowFrames > 50 && quality !== 'fast') {
        slowFrames = 0;
        applyQuality('fast');
        qSel.value = 'fast';
        toast('Switched to Fast graphics to keep movement smooth. You can change this in the sidebar.');
      }
    }
    if (guide.update(now)) needsRender = true;
    if (needsRender) {
      needsRender = false;
      renderer.render(scene, camera);
    }
    lastNow = now;
  };

  // ------------------------------------------------------------------
  // Init
  // ------------------------------------------------------------------
  applyQuality(quality);
  renderFloorChips();
  renderList();
  renderInfo();
  refreshHighlights();
  {
    const b = campusBox();
    const c = b.getCenter(new THREE.Vector3());
    camera.position.set(c.x, 190, c.z + 200);
    controls.target.copy(c);
    controls.update();
    goHome();
  }
  raf = requestAnimationFrame(tick);

  return () => {
    cancelAnimationFrame(raf);
    cleanups.forEach((fn) => fn());
    controls.dispose();
    clearFloor();
    disposeObject(scene);
    texCache.forEach((t) => t.dispose());
    roofTex.dispose();
    ceilTex.dispose();
    renderer.dispose();
    root.remove();
    styleEl.remove();
  };
}

const stopApp = startApp();

if (import.meta.hot) {
  import.meta.hot.dispose(() => {
    stopApp();
  });
}