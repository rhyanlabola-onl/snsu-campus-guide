/**
 * SNSU Main Campus - source data
 * ------------------------------------------------------------------
 * All geometry here was digitised BY EYE from the photographs of the
 * architectural sheets in "SNSU Floor Plan (1).pptx" (slides 12, 15, 17,
 * 18, 26 plus the cleaner 4th-floor photo on slide 8).
 *
 * COORDINATE SYSTEM ("GF" = ground-floor frame)
 *   Units are pixels of the Ground Floor Plan photo (slide 12) as viewed
 *   at 952 px width. x grows to the right of the sheet, y grows DOWN the
 *   sheet (towards Narciso Street). The model keeps the sheet orientation:
 *   sheet-up = -Z in the 3D scene. The sheet's north arrow points toward
 *   the lower right of the sheet, so this is NOT a true-north model.
 *
 * SCALE
 *   The sheets say 1:500 but the photographs carry no usable dimension
 *   strings. The scale below (0.17 m per px) was chosen so that a typical
 *   classroom bay comes out about 7 m wide. Every dimension is therefore a
 *   proportional approximation, NOT an architecturally exact measurement.
 *   Expect +/- 5-10 m of positional error (photo perspective distortion).
 *
 * PROVENANCE of each room (Room.src)
 *   'read'     the label/number was legible on the photo
 *   'inferred' the number follows a legible pattern on another floor but
 *              was itself too blurred to read (e.g. EB 301-312)
 *   'approx'   the space exists on the plan, its label is read, the exact
 *              outline is approximated
 */

export type Pt = readonly [number, number];

export const PX_TO_M = 0.17;
export const FLOOR_H = 3.6; // metres per storey (assumed)
export const ORIGIN_PX: Pt = [440, 690];

export type RoofKind = 'flat' | 'green' | 'hip';

export interface Volume {
  id: string;
  buildingId: string;
  poly: Pt[];
  storeys: number;
  roof: RoofKind;
}

export type Confidence = 'read' | 'approx';

export interface BuildingInfo {
  id: string;
  name: string;
  storeysLabel: string;
  description: string;
  confidence: Confidence;
  wall: number; // hex colour of facade
  labelAt: Pt; // GF position for the 3D name tag
  tagHeight: number; // storeys of the tallest volume (for tag elevation)
  note?: string;
}

export type RoomKind =
  | 'classroom'
  | 'lab'
  | 'office'
  | 'service'
  | 'circulation'
  | 'restroom'
  | 'stair'
  | 'void'
  | 'commercial'
  | 'hall'
  | 'unknown';

export type Src = 'read' | 'inferred' | 'approx';

export interface Room {
  uid: string;
  level: number; // 1..5
  buildingId: string;
  kind: RoomKind;
  name: string;
  code?: string; // e.g. "EB 301"
  x0: number;
  y0: number;
  x1: number;
  y1: number;
  src: Src;
  note?: string;
}

export interface FloorMeta {
  level: number;
  name: string;
  coverage: string;
}

export const FLOORS: FloorMeta[] = [
  {
    level: 1,
    name: 'Ground Floor',
    coverage:
      'Main named facilities from slide 12 (approximate outlines, labels read). Minor offices omitted.',
  },
  {
    level: 2,
    name: 'Second Floor',
    coverage:
      'South frontage labs/offices, west classrooms, east offices and science labs from slide 15. Not every room digitised.',
  },
  {
    level: 3,
    name: 'Third Floor',
    coverage:
      'Slide 26: south classroom strip EB 301-312, voids, corridor, stairs and north-wing rooms. Red room tags are too blurred to read; EB numbers inferred from the 4th-floor pattern.',
  },
  {
    level: 4,
    name: 'Fourth Floor',
    coverage:
      'Slide 8/18: south strip EB-401 to EB-412 (tags legible). North blocks have roofs only at this level.',
  },
  {
    level: 5,
    name: 'Fifth Floor',
    coverage:
      'Slide 17: south strip EB-501 to EB-512 with room names (legible). Other blocks are lower.',
  },
];

// ------------------------------------------------------------------
// Site helpers
// ------------------------------------------------------------------

/** East edge of the campus block (slanted along Magallanes Extension). */
export const eastEdge = (y: number): number => 590 + (y - 290) * 0.125;

export const MAIN_LOT: Pt[] = [
  [150, 288],
  [598, 288],
  [700, 1098],
  [150, 1098],
];
export const ANNEX_LOT: Pt[] = [
  [385, 60],
  [678, 66],
  [647, 255],
  [333, 238],
];
export const ROAD_NARCISO: Pt[] = [
  [0, 1106],
  [900, 1106],
  [900, 1160],
  [0, 1160],
];
export const ROAD_MAGALLANES: Pt[] = [
  [604, 255],
  [650, 255],
  [800, 1106],
  [706, 1106],
];
export const ROAD_NORTH: Pt[] = [
  [60, 255],
  [650, 247],
  [655, 288],
  [60, 292],
];
export const SIDEWALK_NARCISO: Pt[] = [
  [150, 1092],
  [706, 1092],
  [706, 1106],
  [150, 1106],
];

export interface GateDef {
  name: string;
  at: Pt;
}
export const GATES: GateDef[] = [
  { name: 'Entrance Only (Lobby)', at: [407, 1099] },
  { name: 'Exit (SW)', at: [136, 1082] },
  { name: 'Exit Gate 1', at: [700, 1022] },
  { name: 'Exit Gate 2', at: [655, 742] },
  { name: 'Exit Gate 3 (north)', at: [272, 288] },
  { name: 'Exit Gate 3 (east)', at: [626, 383] },
  { name: 'Entry/Exit Gate (annex W)', at: [355, 238] },
  { name: 'Entry/Exit Gate (annex C)', at: [405, 241] },
  { name: 'Entry/Exit Gate (annex E)', at: [590, 256] },
];

export const NEIGHBOURS: { name: string; at: Pt; size: Pt }[] = [
  { name: 'Surigao City Pilot School', at: [70, 700], size: [150, 500] },
  { name: 'Provincial Sports Complex / Grandstand', at: [790, 480], size: [300, 600] },
];

export const WATER_TANKS: Pt[][] = [
  [
    [605, 65],
    [645, 68],
    [642, 92],
    [603, 89],
  ],
  [
    [640, 96],
    [666, 98],
    [664, 118],
    [639, 116],
  ],
];

/** Elevated basketball court deck (floor-2 level) over the ground-level parking undercroft. */
export const COURT_DECK: Pt[] = [
  [300, 690],
  [590, 690],
  [590, 885],
  [300, 885],
];
export const COURT_PLAY = { x0: 362, y0: 748, x1: 527, y1: 836 };
export const FLAG_POLE_AT: Pt = [300, 345];

// ------------------------------------------------------------------
// Buildings
// ------------------------------------------------------------------

export const BUILDINGS: BuildingInfo[] = [
  {
    id: 'eb',
    name: 'Engineering Building (south frontage)',
    storeysLabel: '5 storeys',
    description:
      'Long frontage block on Narciso Street. Ground: Lobby and commercial Spaces 2-12. 2nd: IT / Computer Engineering labs. 3rd-4th: EB classrooms. 5th: science labs, math lab, stock room, jeep office.',
    confidence: 'read',
    wall: 0xe9e4d2,
    labelAt: [420, 1040],
    tagHeight: 5,
    note: 'The name "Engineering Building" is inferred from the EB room prefix and the "Engineering Annex" label on the plans.',
  },
  {
    id: 'rsb',
    name: 'Two-Storey Related Subject Building',
    storeysLabel: '2 storeys',
    description:
      "Offices band behind the frontage (President's Office, VPs, Registrar, Student Center) and the west wing (HRM Lab & Coffee Shop, accounting, records). Green hipped roof on the plans.",
    confidence: 'approx',
    wall: 0xe8dcc0,
    labelAt: [370, 935],
    tagHeight: 2,
  },
  {
    id: 'annex',
    name: 'Three-Storey Engineering Annex',
    storeysLabel: '3 storeys + roof deck',
    description:
      'East wing along Magallanes Extension: transformer, commercial Spaces 1-5, Building & Estates Development, Planning Office. Roof deck labelled on the 4th-floor plan.',
    confidence: 'approx',
    wall: 0xd9d2c0,
    labelAt: [630, 880],
    tagHeight: 3,
  },
  {
    id: 'court',
    name: 'Basketball Court & Parking Undercroft',
    storeysLabel: 'Court deck at 2nd-floor level',
    description:
      'Open-air basketball court with bleachers and a west stage, raised on columns above ground-level parking.',
    confidence: 'approx',
    wall: 0xbfc4c8,
    labelAt: [445, 790],
    tagHeight: 1,
  },
  {
    id: 'tech2',
    name: 'Two-Storey Technology Building',
    storeysLabel: '2 storeys',
    description:
      'Band across the middle of the campus: College Canteen, Bakery, Catering, SSG, stairs, Medical Clinic, IRGO and the main E-W corridor.',
    confidence: 'approx',
    wall: 0xe3d9bf,
    labelAt: [380, 640],
    tagHeight: 2,
  },
  {
    id: 'tech3w',
    name: 'Three-Storey Technology Building (west wing)',
    storeysLabel: '3 storeys',
    description:
      'Civil Engineering Laboratory & Research Center, Foods Laboratory and kitchens, HRM rooms, drafting rooms, computer lab and faculty room around the flag-pole courtyard.',
    confidence: 'approx',
    wall: 0xe6dfc9,
    labelAt: [250, 480],
    tagHeight: 3,
  },
  {
    id: 'tech3n',
    name: 'Three-Storey Technology Building (Automotive wing)',
    storeysLabel: '3 storeys',
    description:
      'Automotive Technology Laboratory at ground level with lecture rooms; classrooms on the upper floors.',
    confidence: 'approx',
    wall: 0xe2dcc6,
    labelAt: [480, 350],
    tagHeight: 3,
  },
  {
    id: 'lib',
    name: 'College Library',
    storeysLabel: '2 storeys (assumed)',
    description: 'Library block between the north wings.',
    confidence: 'approx',
    wall: 0xd7e0d0,
    labelAt: [394, 530],
    tagHeight: 2,
  },
  {
    id: 'garage',
    name: 'Garage & Lecture Rooms',
    storeysLabel: '2 storeys',
    description: 'Garage, lecture rooms COT-151 to COT-157 and corridor along Magallanes Extension.',
    confidence: 'approx',
    wall: 0xdcd5c2,
    labelAt: [540, 485],
    tagHeight: 2,
  },
  {
    id: 'sci',
    name: 'Four-Storey Science Building',
    storeysLabel: '4 storeys',
    description: 'Labelled on the 5th-floor plan; physics, chemistry and biology rooms appear on the 2nd-floor plan.',
    confidence: 'approx',
    wall: 0xe4cfc0,
    labelAt: [548, 540],
    tagHeight: 4,
  },
  {
    id: 'pavtep',
    name: 'Two-Storey PAVTEP Building (Mechanical Technology Lab, RAC Tech)',
    storeysLabel: '2 storeys',
    description: 'North annex across the road: Mechanical Technology Laboratory, RAC Tech rooms and corridor.',
    confidence: 'approx',
    wall: 0xd4d9de,
    labelAt: [480, 200],
    tagHeight: 2,
  },
  {
    id: 'weld',
    name: 'Welding & Fabrication Technology Building',
    storeysLabel: '2 storeys (assumed)',
    description: 'North annex strip on the 5th-floor plan; dashed outline on the ground plan.',
    confidence: 'approx',
    wall: 0xcfd6dc,
    labelAt: [550, 114],
    tagHeight: 2,
  },
  {
    id: 'tech3a',
    name: 'Three-Storey Technology Building (annex classrooms)',
    storeysLabel: '3 storeys',
    description: 'Classroom block COT-161/162 at the west end of the north annex.',
    confidence: 'approx',
    wall: 0xdadfe3,
    labelAt: [415, 128],
    tagHeight: 3,
  },
];

// ------------------------------------------------------------------
// Volumes (building footprints, in GF px)
// ------------------------------------------------------------------

export const VOLUMES: Volume[] = [
  // South frontage, five storeys
  {
    id: 'v-eb',
    buildingId: 'eb',
    poly: [
      [152, 985],
      [684, 985],
      [690, 1092],
      [152, 1092],
    ],
    storeys: 5,
    roof: 'flat',
  },
  // Related subject building: offices band + west wing
  {
    id: 'v-rsb-band',
    buildingId: 'rsb',
    poly: [
      [156, 885],
      [590, 885],
      [590, 985],
      [156, 985],
    ],
    storeys: 2,
    roof: 'hip',
  },
  {
    id: 'v-rsb-west',
    buildingId: 'rsb',
    poly: [
      [158, 690],
      [300, 690],
      [300, 885],
      [158, 885],
    ],
    storeys: 2,
    roof: 'hip',
  },
  // East annex
  {
    id: 'v-annex',
    buildingId: 'annex',
    poly: [
      [590, 690],
      [640, 690],
      [677, 985],
      [590, 985],
    ],
    storeys: 3,
    roof: 'flat',
  },
  // Two-storey technology band
  {
    id: 'v-tech2',
    buildingId: 'tech2',
    poly: [
      [155, 575],
      [626, 575],
      [640, 690],
      [152, 690],
    ],
    storeys: 2,
    roof: 'green',
  },
  // North-west: three-storey technology building around the flag-pole court
  {
    id: 'v-tech3w',
    buildingId: 'tech3w',
    poly: [
      [178, 290],
      [250, 290],
      [250, 395],
      [350, 395],
      [350, 575],
      [169, 575],
    ],
    storeys: 3,
    roof: 'green',
  },
  {
    id: 'v-lib',
    buildingId: 'lib',
    poly: [
      [358, 470],
      [430, 470],
      [430, 575],
      [358, 575],
    ],
    storeys: 2,
    roof: 'green',
  },
  {
    id: 'v-tech3n',
    buildingId: 'tech3n',
    poly: [
      [360, 290],
      [590, 290],
      [612, 470],
      [358, 470],
    ],
    storeys: 3,
    roof: 'green',
  },
  {
    id: 'v-garage',
    buildingId: 'garage',
    poly: [
      [430, 470],
      [612, 470],
      [616, 500],
      [470, 500],
      [470, 575],
      [430, 575],
    ],
    storeys: 2,
    roof: 'green',
  },
  {
    id: 'v-sci',
    buildingId: 'sci',
    poly: [
      [470, 500],
      [616, 500],
      [626, 575],
      [470, 575],
    ],
    storeys: 4,
    roof: 'flat',
  },
  // North annex (across the road)
  {
    id: 'v-tech3a',
    buildingId: 'tech3a',
    poly: [
      [368, 105],
      [462, 105],
      [460, 152],
      [362, 152],
    ],
    storeys: 3,
    roof: 'green',
  },
  {
    id: 'v-weld',
    buildingId: 'weld',
    poly: [
      [466, 100],
      [632, 103],
      [633, 128],
      [468, 126],
    ],
    storeys: 2,
    roof: 'green',
  },
  {
    id: 'v-pavtep',
    buildingId: 'pavtep',
    poly: [
      [352, 160],
      [622, 160],
      [624, 245],
      [338, 238],
    ],
    storeys: 2,
    roof: 'green',
  },
];

// ------------------------------------------------------------------
// Rooms
// ------------------------------------------------------------------

type Tf = (x0: number, y0: number, x1: number, y1: number) => [number, number, number, number];

/** Slide 26 photo frame -> GF (x stretched ~1.11x relative to the ground photo). */
const t3: Tf = (x0, y0, x1, y1) => [
  152 + (x0 - 148) / 1.11,
  y0,
  152 + (x1 - 148) / 1.11,
  y1,
];
/** Slide 15 photo frame -> GF. */
const t2: Tf = (x0, y0, x1, y1) => [
  152 + (x0 - 207) * 1.036,
  y0 + 15,
  152 + (x1 - 207) * 1.036,
  y1 + 15,
];

const rooms: Room[] = [];
let counter = 0;

function add(
  level: number,
  buildingId: string,
  kind: RoomKind,
  name: string,
  box: [number, number, number, number],
  src: Src,
  code?: string,
  note?: string,
): void {
  counter += 1;
  const r: Room = {
    uid: `r${counter}`,
    level,
    buildingId,
    kind,
    name,
    x0: Math.min(box[0], box[2]),
    y0: Math.min(box[1], box[3]),
    x1: Math.max(box[0], box[2]),
    y1: Math.max(box[1], box[3]),
    src,
  };
  if (code !== undefined) r.code = code;
  if (note !== undefined) r.note = note;
  rooms.push(r);
}

// ---------------- Level 1 (ground, slide 12) ----------------
{
  const L = 1;
  // South commercial spaces (RS-2 .. RS-12) and lobby
  const bounds = [152, 194, 236, 279, 320, 362];
  for (let i = 0; i < 5; i += 1) {
    const n = i + 2;
    add(L, 'eb', 'commercial', `Space ${n}`, [bounds[i] as number, 1040, bounds[i + 1] as number, 1090], 'read', `RS-${n}`);
  }
  add(L, 'eb', 'hall', 'Lobby', [362, 1040, 452, 1090], 'read');
  const eb = [452, 492, 535, 577, 619, 660, 688];
  for (let i = 0; i < 6; i += 1) {
    const n = i + 7;
    add(L, 'eb', 'commercial', `Space ${n}`, [eb[i] as number, 1040, eb[i + 1] as number, 1090], 'read', `RS-${n}`);
  }
  add(L, 'eb', 'circulation', 'Corridor (front)', [152, 1010, 684, 1040], 'read');

  // Related subject building band
  add(L, 'rsb', 'hall', 'Student Center (west)', [197, 968, 355, 1010], 'read');
  add(L, 'rsb', 'hall', 'Student Center (east)', [480, 968, 575, 1010], 'read');
  add(L, 'rsb', 'stair', 'Staircase', [400, 985, 435, 1012], 'read');
  add(L, 'eb', 'stair', 'Staircase (east)', [595, 988, 640, 1010], 'read');
  add(L, 'rsb', 'office', "President's Office", [224, 922, 302, 952], 'read', 'M-109');
  add(L, 'rsb', 'office', 'VP Admin', [304, 922, 335, 952], 'read', 'M-112');
  add(L, 'rsb', 'office', 'VP Academic', [335, 922, 365, 952], 'read', 'M-114');
  add(L, 'rsb', 'office', 'VP Research', [365, 922, 405, 952], 'read', 'M-115');
  add(L, 'rsb', 'office', 'MIS Office', [405, 922, 448, 952], 'read', 'M-116');
  add(L, 'rsb', 'office', "Registrar's Office", [452, 922, 560, 952], 'read', 'M-118');
  add(L, 'rsb', 'circulation', 'Corridor', [197, 952, 580, 968], 'read');
  add(L, 'rsb', 'office', 'Campus Director', [168, 960, 196, 995], 'approx');
  add(L, 'rsb', 'office', 'Accounting Office', [168, 818, 205, 852], 'approx');
  add(L, 'rsb', 'office', 'Cashier Office', [175, 770, 205, 800], 'approx', 'M-106');
  add(L, 'rsb', 'office', 'Record Office', [168, 880, 205, 905], 'approx', 'M-104');
  add(L, 'rsb', 'commercial', 'HRM Lab & Coffee Shop', [160, 690, 245, 748], 'read');
  add(L, 'rsb', 'office', 'ICT Office', [262, 735, 302, 775], 'approx');
  add(L, 'rsb', 'office', 'COA Office', [262, 775, 302, 815], 'approx');
  add(L, 'rsb', 'office', 'Supply Office (Bodega)', [352, 858, 440, 885], 'approx');
  // East annex
  add(L, 'annex', 'service', 'Transformer', [640, 855, 672, 885], 'read');
  add(L, 'annex', 'commercial', 'Space 5', [640, 885, 674, 912], 'read', 'RSM-5');
  add(L, 'annex', 'commercial', 'Space 4', [640, 912, 676, 938], 'read', 'RSM-4');
  add(L, 'annex', 'commercial', 'Space 3', [640, 938, 676, 962], 'read', 'RSM-3');
  add(L, 'annex', 'commercial', 'Space 2', [640, 962, 678, 988], 'read', 'RSM-2');
  add(L, 'annex', 'office', 'Building & Estates Development', [592, 928, 638, 962], 'read', 'M-124');
  add(L, 'annex', 'office', 'Planning Office', [592, 962, 638, 990], 'read', 'M-123');

  // Two-storey technology band
  add(L, 'tech2', 'commercial', 'College Canteen', [155, 590, 275, 655], 'read');
  add(L, 'tech2', 'service', 'Bakery', [277, 585, 297, 630], 'read');
  add(L, 'tech2', 'service', 'Catering', [297, 585, 322, 640], 'read');
  add(L, 'tech2', 'office', 'SSG', [324, 595, 346, 625], 'read', 'COT-135');
  add(L, 'tech2', 'stair', 'Staircase', [324, 625, 346, 652], 'read');
  add(L, 'tech2', 'office', 'Medical Clinic', [455, 595, 500, 652], 'read', 'COT-131');
  add(L, 'tech2', 'office', 'Counseling', [505, 592, 530, 612], 'approx');
  add(L, 'tech2', 'office', 'Testing Room', [535, 592, 578, 620], 'approx');
  add(L, 'tech2', 'office', 'Placement', [535, 620, 578, 640], 'approx');
  add(L, 'tech2', 'office', 'IRGO', [582, 595, 626, 652], 'read');
  add(L, 'tech2', 'circulation', 'Main Corridor', [152, 655, 632, 690], 'read');

  // North-west wing (three-storey technology building)
  add(L, 'tech3w', 'lab', 'Civil Engineering Laboratory & Research Center', [180, 330, 245, 505], 'read');
  add(L, 'tech3w', 'lab', 'Foods Laboratory (cold & hot kitchen)', [250, 400, 346, 478], 'read');
  add(L, 'tech3w', 'classroom', 'Lecture Room 1', [250, 480, 298, 502], 'read', 'COT-137');
  add(L, 'tech3w', 'classroom', 'Lecture Room 2', [304, 480, 346, 502], 'read', 'COT-138');
  add(L, 'tech3w', 'office', 'HRM Office (Travel & Tour)', [178, 515, 242, 540], 'read');
  add(L, 'tech3w', 'classroom', 'HRM Class Room', [176, 542, 242, 574], 'read');
  add(L, 'tech3w', 'service', 'Store Room', [286, 535, 346, 570], 'read');

  // Library, garage, automotive
  add(L, 'lib', 'hall', 'College Library', [360, 472, 428, 574], 'read');
  add(L, 'tech3n', 'lab', 'Automotive Technology Laboratory', [366, 296, 586, 380], 'read', 'COT-147');
  add(L, 'tech3n', 'classroom', 'Lecture Room', [362, 382, 410, 402], 'read', 'COT-148');
  add(L, 'tech3n', 'classroom', 'Lecture Room', [362, 402, 410, 422], 'read', 'COT-149');
  add(L, 'tech3n', 'classroom', 'Lecture Room', [362, 422, 410, 442], 'read', 'COT-150');
  add(L, 'tech3n', 'service', 'Tool Room', [412, 436, 446, 468], 'read');
  add(L, 'tech3n', 'classroom', 'Lecture Room', [556, 405, 590, 455], 'read', 'COT-157');
  const lec = [432, 461, 490, 519, 548, 577, 606];
  for (let i = 0; i < 6; i += 1) {
    const n = 151 + i;
    add(L, 'garage', 'classroom', 'Lecture Room', [lec[i] as number, 472, lec[i + 1] as number, 500], 'read', `COT-${n}`);
  }
  add(L, 'garage', 'service', 'Garage', [434, 522, 610, 574], 'read');

  // North annex
  add(L, 'tech3a', 'classroom', 'Class Room', [388, 108, 420, 135], 'read', 'COT-161');
  add(L, 'tech3a', 'classroom', 'Class Room', [420, 108, 452, 135], 'read', 'COT-162');
  add(L, 'pavtep', 'lab', 'Mechanical Technology Laboratory', [450, 162, 617, 228], 'read');
  add(L, 'pavtep', 'lab', 'RAC Tech', [372, 172, 405, 205], 'read', 'COT-158');
  add(L, 'pavtep', 'lab', 'RAC Tech', [405, 172, 440, 205], 'read', 'COT-159');
  add(L, 'pavtep', 'lab', 'RAC Lab', [365, 205, 405, 228], 'read', 'COT-160');
  add(L, 'pavtep', 'circulation', 'Corridor', [345, 228, 622, 244], 'read');
}

// ---------------- Level 2 (slide 15) ----------------
{
  const L = 2;
  // South strip rooms (names read, tags not reliably legible so no code)
  add(L, 'eb', 'restroom', 'CR', [152, 1040, 176, 1090], 'read');
  const it = [176, 213, 250, 287, 324, 362];
  const itNames = ['IT Lab 5', 'IT Lab 4', 'IT Lab 3', 'IT Lab 2', 'IT Lab 1'];
  for (let i = 0; i < 5; i += 1) {
    add(L, 'eb', 'lab', itNames[i] as string, [it[i] as number, 1040, it[i + 1] as number, 1090], 'read');
  }
  add(L, 'eb', 'void', 'Open to Lobby', [362, 1040, 452, 1090], 'read');
  const cs = [452, 494, 536, 578, 620, 660];
  const csNames = [
    'Computer Engg. Lab 1',
    'Computer Engg. Lab 2',
    'Electrical Engg. Lab',
    'Electronic Engg. Lab',
    'CEIT Office',
  ];
  for (let i = 0; i < 5; i += 1) {
    add(L, 'eb', i === 4 ? 'office' : 'lab', csNames[i] as string, [cs[i] as number, 1040, cs[i + 1] as number, 1090], 'read');
  }
  add(L, 'eb', 'restroom', 'CR', [660, 1040, 686, 1090], 'read');
  add(L, 'eb', 'circulation', 'Corridor', [152, 1010, 686, 1040], 'read');
  add(L, 'eb', 'void', 'Open to Below', [255, 985, 380, 1010], 'read');
  add(L, 'eb', 'void', 'Open to Below', [483, 985, 569, 1010], 'read');
  add(L, 'eb', 'stair', 'Staircase (central)', [400, 985, 435, 1012], 'approx');
  add(L, 'eb', 'stair', 'Staircase (east)', [596, 985, 640, 1012], 'approx');

  // West classrooms
  const wy = [700, 728, 758, 788, 840, 893, 930, 962];
  for (let i = 0; i < 7; i += 1) {
    add(L, 'rsb', 'classroom', 'Class Room', t2(232, wy[i] as number, 290, (wy[i + 1] as number) - 2), 'approx');
  }
  // East offices
  add(L, 'rsb', 'office', 'Alumni Office', t2(640, 876, 705, 905), 'approx');
  add(L, 'rsb', 'office', 'BAC Office', t2(640, 913, 700, 940), 'approx');
  add(L, 'rsb', 'office', 'Graduate School', t2(640, 944, 700, 968), 'approx');
  // Science / technology east
  add(L, 'tech2', 'hall', 'Academic Center', t2(430, 455, 480, 665), 'approx');
  add(L, 'garage', 'lab', 'Garments', t2(500, 505, 630, 535), 'approx');
  add(L, 'sci', 'lab', 'Biology Room', t2(500, 538, 556, 560), 'approx');
  add(L, 'sci', 'lab', 'Physics Lab', t2(505, 565, 590, 592), 'approx', 'SB-201');
  add(L, 'sci', 'lab', 'Chemistry Lab', t2(595, 565, 655, 592), 'approx', 'SB-202');
}

// ---------------- Level 3 (slide 26) ----------------
{
  const L = 3;
  const SRC_NOTE =
    'Room tag on slide 26 is too blurred to read. Number follows the legible EB-401..412 sequence on the 4th floor (EB-401 at the east end).';
  add(L, 'eb', 'restroom', 'CR', [152, 1040, 176, 1090], 'read');
  add(L, 'eb', 'restroom', 'CR', [668, 1040, 688, 1090], 'read');
  for (let n = 1; n <= 12; n += 1) {
    const x0 = 176 + (12 - n) * 41;
    add(L, 'eb', 'classroom', 'Class Room', [x0, 1040, x0 + 41, 1090], 'inferred', `EB ${300 + n}`, SRC_NOTE);
  }
  add(L, 'eb', 'circulation', 'Corridor', [152, 1010, 688, 1040], 'read');
  add(L, 'eb', 'void', 'Open to Below', t3(262, 985, 400, 1012), 'read');
  add(L, 'eb', 'void', 'Open to Below', t3(515, 985, 610, 1012), 'read');
  add(L, 'eb', 'unknown', 'Room (label unreadable)', t3(405, 985, 425, 1012), 'approx');
  add(L, 'eb', 'stair', 'Staircase (central)', t3(425, 985, 465, 1012), 'approx', undefined, 'Position of the stair matches the 4th-floor plan.');
  add(L, 'eb', 'unknown', 'Room (label unreadable)', t3(465, 985, 490, 1012), 'approx');
  add(L, 'eb', 'stair', 'Staircase (east)', t3(640, 985, 686, 1010), 'approx');

  // North-west wing (3rd floor of the three-storey technology building)
  const dy = [308, 352, 392, 432, 470, 510, 548];
  for (let i = 0; i < 6; i += 1) {
    add(L, 'tech3w', 'classroom', 'Drafting Room', t3(213, dy[i] as number, 265, dy[i + 1] as number), 'read');
  }
  add(L, 'tech3w', 'office', 'Faculty Room', t3(213, 548, 270, 566), 'read');
  add(L, 'tech3w', 'classroom', 'Class Room', t3(285, 395, 332, 435), 'read');
  add(L, 'tech3w', 'classroom', 'Class Room', t3(332, 395, 378, 435), 'read');
  add(L, 'tech3w', 'classroom', 'Drafting Room', t3(285, 440, 330, 485), 'read');
  add(L, 'tech3w', 'classroom', 'Drafting Room', t3(330, 440, 375, 465), 'read');
  add(L, 'tech3w', 'lab', 'Computer Lab', t3(330, 465, 375, 500), 'read');
  add(L, 'tech3w', 'circulation', 'Corridor', t3(268, 500, 380, 520), 'read');
  add(L, 'tech3w', 'unknown', 'Room (label unreadable)', t3(285, 522, 322, 562), 'approx');

  // North-east classrooms
  const ne = [395, 432, 470, 520, 575];
  for (let i = 0; i < 4; i += 1) {
    add(L, 'tech3n', 'classroom', 'Class Room', t3(ne[i] as number, 318, ne[i + 1] as number, 365), 'read');
  }
  add(L, 'tech3n', 'circulation', 'Corridor', t3(395, 365, 600, 380), 'read');
  const nm = [455, 510, 565, 603];
  for (let i = 0; i < 3; i += 1) {
    add(L, 'tech3n', 'classroom', 'Class Room', t3(nm[i] as number, 380, nm[i + 1] as number, 425), 'read');
  }
  add(L, 'sci', 'classroom', 'Class Room', t3(470, 520, 555, 562), 'read');
  add(L, 'sci', 'classroom', 'Class Room', t3(555, 520, 620, 562), 'read');
}

// ---------------- Level 4 (slide 8 / 18) ----------------
{
  const L = 4;
  add(L, 'eb', 'restroom', 'CR', [152, 1040, 176, 1090], 'read', 'MCR-402');
  add(L, 'eb', 'restroom', 'CR', [668, 1040, 688, 1090], 'read', 'MCR-401');
  for (let n = 1; n <= 12; n += 1) {
    const x0 = 176 + (12 - n) * 41;
    const drafting = n === 5;
    add(L, 'eb', 'classroom', drafting ? 'Drafting Room' : 'Class Room', [x0, 1040, x0 + 41, 1090], 'read', `EB ${400 + n}`);
  }
  add(L, 'eb', 'circulation', 'Corridor', [152, 1010, 688, 1040], 'read');
  add(L, 'eb', 'void', 'Open to Below', [255, 985, 380, 1010], 'read');
  add(L, 'eb', 'void', 'Open to Below', [483, 985, 569, 1010], 'read');
  add(L, 'eb', 'stair', 'Staircase (central)', [395, 985, 440, 1012], 'read');
  add(L, 'eb', 'stair', 'Staircase (east)', [595, 985, 640, 1012], 'read');
}

// ---------------- Level 5 (slide 17) ----------------
{
  const L = 5;
  add(L, 'eb', 'restroom', 'CR', [152, 1040, 176, 1090], 'read', 'MCR-502');
  add(L, 'eb', 'restroom', 'CR', [668, 1040, 688, 1090], 'read', 'MCR-501');
  const names: Record<number, [string, RoomKind]> = {
    12: ['Chemistry Laboratory', 'lab'],
    11: ['Physics Laboratory', 'lab'],
    10: ['Physics Lecture Room', 'classroom'],
    9: ['Biology Lab', 'lab'],
    8: ['Biology Lecture Room', 'classroom'],
    7: ['Math Lab', 'lab'],
    6: ['Stock Room', 'service'],
    5: ['Class Room', 'classroom'],
    4: ['Class Room', 'classroom'],
    3: ['Class Room', 'classroom'],
    2: ['Class Room', 'classroom'],
    1: ['Jeep Office', 'office'],
  };
  for (let n = 1; n <= 12; n += 1) {
    const x0 = 176 + (12 - n) * 41;
    const def = names[n] as [string, RoomKind];
    add(L, 'eb', def[1], def[0], [x0, 1040, x0 + 41, 1090], 'read', `EB ${500 + n}`);
  }
  add(L, 'eb', 'circulation', 'Corridor', [152, 1010, 688, 1040], 'read');
  add(L, 'eb', 'void', 'Open to Below', [255, 985, 380, 1010], 'read');
  add(L, 'eb', 'void', 'Open to Below', [483, 985, 569, 1010], 'read');
  add(L, 'eb', 'stair', 'Staircase (central)', [395, 985, 440, 1012], 'read');
  add(L, 'eb', 'stair', 'Staircase (east)', [595, 985, 640, 1012], 'read');
}

export const ROOMS: readonly Room[] = rooms;