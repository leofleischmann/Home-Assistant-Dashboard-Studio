/** Turns the plan into triangles for the graphics card, and knows where a point ends up on screen. */
import { BOUNDS, FURNITURE, GAPS, OUTLINE, outlineSegments, WALLS, WINDOWS, type Point, type Segment, type Shape, type Tint } from '../plan';

/**
 * Numbers per corner: position (x, y, z), wall height, outward direction (x, y),
 * light (u, v), shade, material, is floor, colour (r, g, b).
 */
export const STRIDE = 14;
/** From 3 on: screens, one material per device. */
export const MATERIAL = { lit: 0, cut: 1, glass: 2, screen: 3 } as const;

const THICKNESS = 14;
const SLAB = 22;
/** How far in front of a surface its light is read from the floor. */
const REACH = 11;
const TURN = Math.PI * 2;
const NEUTRAL: Tint = [1, 1, 1];
const [left, top, width, depth] = BOUNDS;

type Corner = { x: number; y: number; z: number; rise?: number };
type Look = { tone: number; material?: number; outward?: Point; isFloor?: boolean; tint?: Tint };

export function buildFlat(screens: readonly string[]): Float32Array {
  const out: number[] = [];
  /** `light` says for each corner which spot on the floor lights it. */
  const quad = (corners: readonly Corner[], light: readonly Point[], { tone, material = 0, outward = [0, 0], isFloor = false, tint = NEUTRAL }: Look) => {
    for (const i of [0, 1, 2, 0, 2, 3]) {
      const { x, y, z, rise = 0 } = corners[i];
      const [lx, ly] = light[i];
      out.push(x, y, z, rise, outward[0], outward[1], (lx - left) / width, (ly - top) / depth, tone, material, isFloor ? 1 : 0, ...tint);
    }
  };
  const four = (p: Point): Point[] => [p, p, p, p];

  const floor: Point[] = [[left, top], [left + width, top], [left + width, top + depth], [left, top + depth]];
  quad(floor.map(([x, y]) => ({ x, y, z: 0 })), floor, { tone: 1, isFloor: true });

  /** A wall as a block around its centre line. */
  const wall = ([ax, ay, bx, by]: Segment, outward: Point, extend: number) => {
    const length = Math.hypot(bx - ax, by - ay);
    if (length < 1) return;
    const [dx, dy] = [(bx - ax) / length, (by - ay) / length];
    const a: Point = [ax - dx * extend, ay - dy * extend];
    const b: Point = [bx + dx * extend, by + dy * extend];
    const half = THICKNESS / 2;
    for (const side of [1, -1]) {
      const [nx, ny] = [-dy * side, dx * side];
      const off = ([x, y]: Point, by2: number): Point => [x + nx * by2, y + ny * by2];
      const [p, q, lp, lq] = [off(a, half), off(b, half), off(a, half + REACH), off(b, half + REACH)];
      quad([{ x: p[0], y: p[1], z: 0 }, { x: q[0], y: q[1], z: 0 }, { x: q[0], y: q[1], z: 0, rise: 1 }, { x: p[0], y: p[1], z: 0, rise: 1 }],
        [lp, lq, lq, lp], { tone: Math.abs(nx) > 0.5 ? 0.8 : 0.92, outward });
    }
    for (const [[x, y], sign] of [[a, -1], [b, 1]] as const) {
      quad([[-1, 0], [1, 0], [1, 1], [-1, 1]].map(([s, rise]) => ({ x: x - dy * half * s, y: y + dx * half * s, z: 0, rise })),
        four([x + dx * sign * REACH, y + dy * sign * REACH]), { tone: 0.86, outward });
    }
    const cap = (from: Point, to: Point, w: number, z: number, material: number) =>
      quad(([[from, -1], [from, 1], [to, 1], [to, -1]] as const).map(([[x, y], s]) => ({ x: x - dy * w * s, y: y + dx * w * s, z, rise: 1 })),
        [from, from, to, to], { tone: 1, material, outward });
    cap(a, b, half, 0, MATERIAL.cut);
    // A window belongs to the wall it lies on.
    for (const [wx, wy, vx, vy] of WINDOWS) {
      const along = ((wx + vx) / 2 - ax) * dx + ((wy + vy) / 2 - ay) * dy;
      const away = Math.abs((wx - ax) * dy - (wy - ay) * dx) + Math.abs((vx - ax) * dy - (vy - ay) * dx);
      if (away < 1 && along > 0 && along < length) cap([wx, wy], [vx, vy], half * 0.62, 0.8, MATERIAL.glass);
    }
  };

  for (const edge of outlineSegments) {
    const [ax, ay, bx, by] = edge;
    const length = Math.hypot(bx - ax, by - ay);
    const outward: Point = [(by - ay) / length, -(bx - ax) / length];
    for (const piece of cutGaps(edge)) wall(piece, outward, THICKNESS / 2);
    const corner = (x: number, y: number, z: number): Corner => ({ x: x + (outward[0] * THICKNESS) / 2, y: y + (outward[1] * THICKNESS) / 2, z });
    quad([corner(ax, ay, 0), corner(bx, by, 0), corner(bx, by, -SLAB), corner(ax, ay, -SLAB)], four([-9e3, -9e3]), { tone: 0.8 });
  }
  for (const segment of WALLS) wall(segment, [0, 0], 0);

  /** An upright surface, lit by the floor in front of it. */
  const side = ([ax, ay]: Point, [bx, by]: Point, high: number, low: number, look: Look) => {
    const length = Math.hypot(bx - ax, by - ay) || 1;
    const [nx, ny] = [((by - ay) / length) * REACH, (-(bx - ax) / length) * REACH];
    quad([{ x: ax, y: ay, z: low }, { x: bx, y: by, z: low }, { x: bx, y: by, z: high }, { x: ax, y: ay, z: high }],
      [[ax + nx, ay + ny], [bx + nx, by + ny], [bx + nx, by + ny], [ax + nx, ay + ny]], look);
  };

  const add = (shape: Shape) => {
    const { tint } = shape;
    if (shape.kind === 'box') {
      const [x, y, w, d, high, low] = shape.at;
      const material = shape.screen ? MATERIAL.screen + screens.indexOf(shape.screen) : MATERIAL.lit;
      const c: Point[] = [[x, y], [x + w, y], [x + w, y + d], [x, y + d]];
      quad(c.map(([cx, cy]) => ({ x: cx, y: cy, z: high })), c, { tone: 1.12, material, tint });
      c.forEach((a, i) => side(a, c[(i + 1) % 4], high, low, { tone: i % 2 ? 0.62 : 0.76, material, tint }));
    } else if (shape.kind === 'round') {
      const [cx, cy, rx, ry, high, low] = shape.at;
      const sides = 20;
      const rim = (i: number): Point => [cx + rx * Math.cos((i / sides) * TURN), cy + ry * Math.sin((i / sides) * TURN)];
      for (let i = 0; i < sides; i++) {
        const [a, b] = [rim(i), rim(i + 1)];
        quad(([[cx, cy], a, b, b] as Point[]).map(([x, y]) => ({ x, y, z: high })), [[cx, cy], a, b, b], { tone: 1.12, tint });
        side(a, b, high, low, { tone: 0.68 + 0.12 * Math.sin((i / sides) * TURN), tint });
      }
    } else {
      // A faceted ball: every face is a little brighter or darker, like leaves.
      const [cx, cy, radius, z] = shape.at;
      const [around, down] = [9, 6];
      const point = (i: number, j: number): Corner => {
        const bump = 0.84 + 0.3 * Math.abs(Math.sin((i % around) * 2.7 + j * 4.1 + cx));
        const ring = Math.sin((j / down) * Math.PI) * radius * bump;
        const angle = ((i % around) / around) * TURN;
        return { x: cx + ring * Math.cos(angle), y: cy + ring * Math.sin(angle), z: z + Math.cos((j / down) * Math.PI) * radius * 0.92 };
      };
      for (let j = 0; j < down; j++) for (let i = 0; i < around; i++) {
        const tone = (1.18 - (j / down) * 0.6) * (0.82 + 0.36 * Math.abs(Math.sin(i * 5.3 + j * 2.9 + cy)));
        quad([point(i, j), point(i + 1, j), point(i + 1, j + 1), point(i, j + 1)], four([cx, cy]), { tone, tint });
      }
    }
  };
  FURNITURE.forEach(add);
  return new Float32Array(out);
}

function cutGaps([ax, ay, bx, by]: Segment): Segment[] {
  const length = Math.hypot(bx - ax, by - ay);
  const [dx, dy] = [(bx - ax) / length, (by - ay) / length];
  let pieces: [number, number][] = [[0, length]];
  for (const [gx, gy, hx, hy] of GAPS) {
    const away = Math.abs((gx - ax) * dy - (gy - ay) * dx) + Math.abs((hx - ax) * dy - (hy - ay) * dx);
    const [from, to] = [(gx - ax) * dx + (gy - ay) * dy, (hx - ax) * dx + (hy - ay) * dy].sort((p, q) => p - q);
    if (away > 1 || to <= 0 || from >= length) continue;
    pieces = pieces.flatMap(([s, e]): [number, number][] => [[s, Math.min(e, from)], [Math.max(s, to), e]]).filter(([s, e]) => e - s > 1);
  }
  return pieces.map(([s, e]): Segment => [ax + dx * s, ay + dy * s, ax + dx * e, ay + dy * e]);
}

/* ── Camera ───────────────────────────────────────────────── */

/** Degrees around the vertical axis, and tilt; 0 looks straight down. */
export type View = { yaw: number; tilt: number };
export type Place = readonly [number, number, number];
/** 1 shows the whole flat; more brings `anchor` to the centre. */
export type Lens = { zoom: number; anchor: Place };

export const DISTANCE = 4200;
export const CENTER: Point = [left + width / 2, top + depth / 2];
const RAD = Math.PI / 180;
const EXTENT = OUTLINE.flatMap(([x, y]): Place[] => [[x, y, -SLAB], [x, y, 92]]);

export type Camera = ReturnType<typeof createCamera>;

/** Fits the flat into the picture at every angle, without touching the edge. */
export function createCamera({ yaw, tilt }: View, w: number, h: number, padding: number, { zoom, anchor }: Lens = { zoom: 1, anchor: [...CENTER, 0] }) {
  const [cy, sy, ct, st] = [Math.cos(yaw * RAD), Math.sin(yaw * RAD), Math.cos(tilt * RAD), Math.sin(tilt * RAD)];
  /** On the picture plane, in centimetres. */
  const raw = ([x, y, z]: Place): Point => {
    const [px, py] = [x - CENTER[0], CENTER[1] - y];
    const [qx, qy] = [px * cy - py * sy, px * sy + py * cy];
    const near = (DISTANCE - (z * ct - qy * st)) / DISTANCE;
    return [qx / near, (qy * ct + z * st) / near];
  };
  /** The other way round, for a point at height `z`. */
  const flat = (u: number, v: number, z: number): Point => {
    const qy = ((v * (DISTANCE - z * ct)) / DISTANCE - z * st) / (ct - (v * st) / DISTANCE);
    const qx = (u * (DISTANCE - (z * ct - qy * st))) / DISTANCE;
    return [qx * cy + qy * sy + CENTER[0], CENTER[1] - (qy * cy - qx * sy)];
  };
  const fitTo = (places: readonly Place[], margin: number) => {
    const points = places.map(raw);
    const [us, vs] = [points.map(([u]) => u), points.map(([, v]) => v)];
    const [x0, x1, y0, y1] = [Math.min(...us), Math.max(...us), Math.min(...vs), Math.max(...vs)];
    return { x: (x0 + x1) / 2, y: (y0 + y1) / 2, scale: Math.min((w - margin * 2) / (x1 - x0), (h - margin * 2) / (y1 - y0)) };
  };
  const whole = fitTo(EXTENT, padding);
  const scale = whole.scale * zoom;
  // The closer, the further the centre may move. Zoomed out it is fixed, so
  // zooming out always ends at the whole flat.
  const [ax, ay] = raw(anchor);
  const slack = (size: number) => (size / 2) * (1 / whole.scale - 1 / scale) * 1.3;
  const mx = Math.max(whole.x - slack(w), Math.min(whole.x + slack(w), ax));
  const my = Math.max(whole.y - slack(h), Math.min(whole.y + slack(h), ay));

  return {
    trig: [cy, sy, ct, st] as const,
    fit: [(2 * scale) / w, (2 * scale) / h, (-2 * scale * mx) / w, (-2 * scale * my) / h] as const,
    project: (x: number, y: number, z: number): Point => {
      const [px, py] = raw([x, y, z]);
      return [w / 2 + (px - mx) * scale, h / 2 - (py - my) * scale];
    },
    unproject: (px: number, py: number, z: number): Point => flat((px - w / 2) / scale + mx, (h / 2 - py) / scale + my, z),
    zoomFor: (places: readonly Place[], margin: number) => fitTo(places, margin).scale / whole.scale,
    /** Where the centre has to go so that `place` stays under this pixel at zoom `to`. */
    hold: (place: Place, px: number, py: number, to: number): Point => {
      const [u, v] = raw(place);
      const s = whole.scale * to;
      return flat(u - (px - w / 2) / s, v - (h / 2 - py) / s, place[2]);
    },
  };
}
