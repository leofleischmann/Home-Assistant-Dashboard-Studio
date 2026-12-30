/**
 * The flat: walls, windows, rooms, furniture. This is the only file to change
 * for another home. All lengths are in centimetres, x to the right, y down,
 * heights from the floor up.
 */

export type Point = readonly [number, number];
export type Segment = readonly [number, number, number, number];
/** x, y, width, depth */
export type Rect = readonly [number, number, number, number];
export type Tint = readonly [number, number, number];

export type Room = {
  name: string;
  rect: Rect;
  /** Where the lamps of this light hang. */
  lamps: readonly Point[];
  light: string;
  temperature: string;
  humidity: string;
  cover?: string;
  climate?: string;
  player?: string;
};

/** Where north is: 0 = up on the plan, 90 = right. Decides where the sun comes in. */
export const NORTH = 0;

/** Clockwise. Everything outside stays transparent. */
export const OUTLINE: readonly Point[] = [[0, 0], [1180, 0], [1180, 560], [780, 560], [780, 780], [0, 780]];

/** Inner walls, interrupted at the doors. */
export const WALLS: readonly Segment[] = [
  [420, 0, 420, 300], [420, 300, 520, 300], [602, 300, 680, 300], [640, 0, 640, 300],
  [762, 300, 1180, 300], [780, 300, 780, 326], [780, 410, 780, 560],
];

/** Openings in the outline: the front door. */
export const GAPS: readonly Segment[] = [[780, 600, 780, 692]];

export const WINDOWS: readonly Segment[] = [
  [110, 0, 310, 0], [490, 0, 570, 0], [770, 0, 1050, 0], [1180, 90, 1180, 220], [1180, 350, 1180, 510],
  [90, 780, 370, 780], [450, 780, 690, 780], [0, 400, 0, 520], [0, 580, 0, 700],
];

const room = (id: string, name: string, rect: Rect, lamps: readonly Point[], more: Partial<Room> = {}): Room => ({
  name, rect, lamps, light: `light.${id}`, temperature: `sensor.${id}_temperature`, humidity: `sensor.${id}_humidity`, ...more,
});

export const ROOMS: readonly Room[] = [
  room('living_room', 'Living', [0, 300, 780, 480], [[230, 600], [520, 470]], {
    cover: 'cover.living_room', climate: 'climate.living_room', player: 'media_player.living_room',
  }),
  room('kitchen', 'Kitchen', [0, 0, 420, 300], [[150, 190], [270, 190]]),
  room('bathroom', 'Bath', [420, 0, 220, 300], [[540, 150]]),
  room('bedroom', 'Bedroom', [640, 0, 540, 300], [[797, 44], [1057, 44]], { cover: 'cover.bedroom', climate: 'climate.bedroom' }),
  room('office', 'Office', [780, 300, 400, 260], [[960, 430]], { cover: 'cover.office' }),
];

/** Appliances whose power is written into the model; `above` watts they also glow. */
export const DEVICES = [
  { name: 'TV', power: 'sensor.tv_power', label: [748, 480, 132], above: 30, glow: [700, 480], rgb: [0.42, 0.62, 1], strength: 0.42 },
  { name: 'Desk', power: 'sensor.desk_power', label: [1120, 430, 134], above: 40, glow: [1060, 430], rgb: [0.55, 0.72, 1], strength: 0.24 },
] as const;

/* ── Furniture ────────────────────────────────────────────── */

export type Shape =
  /** x, y, width, depth, top, bottom */
  | { kind: 'box'; at: readonly [number, number, number, number, number, number]; tint: Tint; screen?: string }
  /** centre, half axes, top, bottom */
  | { kind: 'round'; at: readonly [number, number, number, number, number, number]; tint: Tint }
  /** centre, radius, height of the centre */
  | { kind: 'leaves'; at: readonly [number, number, number, number]; tint: Tint };

const OAK: Tint = [0.86, 0.72, 0.55];
const WALNUT: Tint = [0.5, 0.38, 0.31];
const WHITE: Tint = [1, 0.99, 0.97];
const LINEN: Tint = [0.86, 0.82, 0.76];
const SAGE: Tint = [0.55, 0.64, 0.56];
const RUST: Tint = [0.78, 0.44, 0.32];
const BLACK: Tint = [0.19, 0.19, 0.22];
const STEEL: Tint = [0.58, 0.6, 0.64];
const STONE: Tint = [0.42, 0.43, 0.47];
const LEAF: Tint = [0.4, 0.64, 0.38];
const WATER: Tint = [0.6, 0.7, 0.8];

const box = (tint: Tint, x: number, y: number, width: number, depth: number, top: number, bottom = 0): Shape =>
  ({ kind: 'box', at: [x, y, width, depth, top, bottom], tint });
const round = (tint: Tint, x: number, y: number, rx: number, ry: number, top: number, bottom = 0): Shape =>
  ({ kind: 'round', at: [x, y, rx, ry, top, bottom], tint });

const plant = (x: number, y: number, pot: number, crown: number, height: number, stand = 0): Shape[] => [
  round(WHITE, x, y, pot, pot, stand + pot * 1.6, stand),
  { kind: 'leaves', at: [x, y, crown, stand + height], tint: LEAF },
  { kind: 'leaves', at: [x + crown * 0.45, y - crown * 0.3, crown * 0.62, stand + height + crown * 0.55], tint: [0.46, 0.7, 0.42] },
];

/** A chair looking at (tx, ty). */
function chair(x: number, y: number, tx: number, ty: number, tint: Tint = OAK): Shape[] {
  const sideways = Math.abs(tx - x) > Math.abs(ty - y);
  const back = sideways ? (tx > x ? -21 : 16) : ty > y ? -21 : 16;
  return [
    box(tint, x - 21, y - 21, 42, 42, 46, 42), round(BLACK, x, y, 5, 5, 42),
    sideways ? box(tint, x + back, y - 19, 5, 38, 82, 46) : box(tint, x - 19, y + back, 38, 5, 82, 46),
  ];
}

const books: Tint[] = [RUST, [0.36, 0.46, 0.62], SAGE, [0.84, 0.7, 0.42], [0.62, 0.52, 0.66]];
/** A shelf whose open side faces down on the plan. */
const shelf = (x: number, y: number, width: number, depth: number, top: number): Shape[] => [
  box(OAK, x, y, width, depth, top),
  ...[6, 48, 90].filter((z) => z + 36 < top).flatMap((z, i): Shape[] => [
    box(WALNUT, x + 4, y + depth, width - 8, 1, z + 36, z),
    ...[0, 1, 2, 3].map((n) => box(books[(i * 2 + n) % books.length], x + 8 + n * (width / 4.6), y + depth + 1, width / 6.5, 2, z + 20 + ((i + n) % 3) * 6, z)),
  ]),
];

export const FURNITURE: readonly Shape[] = [
  // Living: corner sofa towards the TV, round table, dining place at the window
  box([0.74, 0.68, 0.6], 330, 382, 330, 226, 1.5), box([0.8, 0.75, 0.67], 344, 396, 302, 198, 2),
  box(SAGE, 318, 372, 92, 236, 42), box(SAGE, 300, 372, 20, 236, 74), box(SAGE, 318, 356, 250, 18, 74), box(SAGE, 410, 374, 158, 84, 42),
  box(RUST, 326, 556, 16, 42, 66, 42), box(LINEN, 326, 430, 16, 46, 68, 42), box(LINEN, 504, 376, 48, 15, 66, 42),
  round(WALNUT, 520, 530, 44, 44, 36, 32), round(BLACK, 520, 530, 14, 14, 32), round(WHITE, 508, 520, 9, 9, 44, 36),
  box(WALNUT, 734, 418, 38, 138, 42), box(BLACK, 766, 424, 5, 124, 122, 52),
  { kind: 'box', at: [764.5, 427, 1.5, 118, 119, 55], tint: WHITE, screen: 'sensor.tv_power' },
  round(OAK, 150, 640, 68, 68, 75, 70), round(BLACK, 150, 640, 12, 12, 70), round(BLACK, 150, 640, 34, 34, 3),
  ...chair(150, 545, 150, 640), ...chair(150, 735, 150, 640), ...chair(55, 640, 150, 640), ...chair(245, 640, 150, 640),
  ...plant(150, 640, 7, 13, 26, 75), ...plant(46, 738, 19, 38, 88), ...plant(410, 744, 16, 30, 70), ...plant(728, 744, 20, 42, 98),
  ...shelf(432, 309, 82, 30, 132),
  box(OAK, 612, 722, 84, 32, 44), box(LINEN, 614, 724, 80, 28, 50, 44),
  // Kitchen: a row at the outer wall, island with three stools
  box(WHITE, 72, 9, 278, 58, 86), box(STONE, 70, 9, 282, 61, 90, 86), box(BLACK, 214, 14, 62, 48, 91, 90), box(STEEL, 110, 18, 50, 38, 91, 90),
  ...[130, 190, 250, 310].map((x) => box(STEEL, x, 67.5, 1.5, 0.8, 80, 8)),
  box(BLACK, 214, 66.5, 62, 1.5, 78, 24), box(STEEL, 353, 9, 60, 62, 150), box(BLACK, 356, 70.5, 2, 1.5, 120, 60), box(WALNUT, 9, 9, 62, 60, 150),
  box(SAGE, 100, 158, 220, 74, 86), box(WHITE, 94, 152, 232, 100, 91, 86),
  ...[140, 210, 280].flatMap((x) => [round(OAK, x, 278, 17, 17, 66, 62), round(BLACK, x, 278, 4, 4, 62)]),
  ...plant(300, 186, 8, 14, 26, 91), round(RUST, 128, 190, 15, 15, 97, 91),
  // Bath: tub at the window, basin and washing machine
  box(WHITE, 429, 9, 86, 176, 56), round(WATER, 472, 97, 32, 76, 56.8, 50), box(STEEL, 466, 14, 10, 5, 84, 56),
  box(WALNUT, 584, 24, 47, 104, 80), box(WHITE, 582, 22, 49, 108, 85, 80), round(WATER, 604, 76, 17, 24, 85.6, 84), box(STEEL, 622, 73, 8, 6, 102, 85),
  box([0.76, 0.87, 1], 631, 30, 1.5, 92, 150, 100),
  box(WHITE, 572, 150, 58, 60, 85), box(STEEL, 570.5, 170, 1.5, 22, 70, 40),
  round(WHITE, 604, 256, 26, 19, 42), box(WHITE, 618, 236, 13, 40, 80), round(WATER, 602, 256, 16, 11, 42.8, 40),
  // Bedroom: bed between two lamps, wardrobe, dresser
  box([0.7, 0.66, 0.66], 770, 40, 314, 236, 1.5),
  box(WALNUT, 836, 9, 182, 10, 96), box(WALNUT, 840, 19, 174, 206, 26), box(WHITE, 842, 21, 170, 202, 46, 26),
  box(WHITE, 852, 28, 70, 42, 58, 46), box(WHITE, 932, 28, 70, 42, 58, 46), box([0.44, 0.52, 0.64], 838, 92, 178, 134, 52, 22), box(LINEN, 838, 92, 178, 26, 54, 46),
  ...[797, 1057].flatMap((x) => [box(OAK, x - 20, 14, 40, 38, 42), round(BLACK, x, 32, 3, 3, 62, 42), round([1, 0.94, 0.82], x, 32, 12, 12, 80, 60)]),
  box(WHITE, 649, 60, 60, 200, 150), ...[126, 193].map((y) => box(STEEL, 709, y, 1, 1.5, 140, 10)),
  box(OAK, 1112, 232, 58, 58, 74), ...plant(1141, 260, 10, 20, 34, 74),
  // Office: desk at the window, two screens, reading corner
  box(OAK, 1096, 344, 72, 172, 74, 70), box(BLACK, 1100, 348, 6, 6, 70), box(BLACK, 1100, 506, 6, 6, 70), box(BLACK, 1130, 470, 30, 42, 46),
  ...[364, 436].flatMap((y): Shape[] => [
    box(BLACK, 1142, y, 4, 62, 116, 82), { kind: 'box', at: [1140.5, y + 2, 1.5, 58, 114, 84], tint: WHITE, screen: 'sensor.desk_power' }, box(BLACK, 1143, y + 26, 8, 10, 82, 74),
  ]),
  box(BLACK, 1106, 412, 16, 44, 76, 74), box(LINEN, 1040, 406, 46, 48, 50, 42), box(LINEN, 1032, 408, 9, 44, 104, 46), round(BLACK, 1062, 430, 6, 6, 42),
  ...shelf(806, 309, 150, 30, 132),
  round(RUST, 836, 506, 38, 38, 38), box(RUST, 794, 474, 14, 64, 76), round(OAK, 900, 528, 17, 17, 48, 45), round(BLACK, 900, 528, 3, 3, 45),
];

export const outlineSegments: readonly Segment[] = OUTLINE.map(([x, y], i) => {
  const [nx, ny] = OUTLINE[(i + 1) % OUTLINE.length];
  return [x, y, nx, ny];
});

const xs = OUTLINE.map(([x]) => x);
const ys = OUTLINE.map(([, y]) => y);
export const BOUNDS: Rect = [Math.min(...xs), Math.min(...ys), Math.max(...xs) - Math.min(...xs), Math.max(...ys) - Math.min(...ys)];
