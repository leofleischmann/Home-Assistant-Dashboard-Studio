/**
 * How light spreads through the flat. Plain arithmetic, no React, no WebGL.
 *
 * Every lamp gets a field once: for each spot on the floor, how much of it
 * arrives there. Walls stop light, doors let it through, and part of it bounces
 * on. That is the expensive half, and walls do not move, so it is done once.
 * After that a picture is just a sum: field × brightness × colour. That is why
 * dimming stays smooth even on an old wall tablet.
 */
import { BOUNDS, NORTH, outlineSegments, WALLS, WINDOWS, type Point, type Rect, type Segment } from '../plan';

export type Field = Float32Array;
export type Layer = { field: Field; /** Linear, 0…1 per channel. */ rgb: readonly number[]; level: number };

/** Size of a cell in centimetres. */
const CELL = 8;
const ANGLES = 720;
const TAU = Math.PI * 2;
const RAD = Math.PI / 180;
/** Lower and upper edge of the windows. */
const SILL = 40;
const LINTEL = 225;

const walls: readonly Segment[] = [...outlineSegments, ...WALLS];
const [left, top, width, depth] = BOUNDS;
export const COLS = Math.round(width / CELL);
export const ROWS = Math.round(depth / CELL);
const count = COLS * ROWS;
const X = (i: number) => left + ((i % COLS) + 0.5) * CELL;
const Y = (i: number) => top + (Math.floor(i / COLS) + 0.5) * CELL;

/** Distance from a point in direction (dx, dy) to a segment, or Infinity. */
function hit(px: number, py: number, dx: number, dy: number, [ax, ay, bx, by]: Segment): number {
  const [sx, sy] = [bx - ax, by - ay];
  const det = dx * sy - dy * sx;
  if (Math.abs(det) < 1e-9) return Infinity;
  const t = ((ax - px) * sy - (ay - py) * sx) / det;
  const u = ((ax - px) * dy - (ay - py) * dx) / det;
  return t > 0.01 && u >= 0 && u <= 1 ? t : Infinity;
}

function nearest(px: number, py: number, dx: number, dy: number, segments: readonly Segment[]): number {
  let min = Infinity;
  for (const segment of segments) min = Math.min(min, hit(px, py, dx, dy, segment));
  return min;
}

/** An odd number of edges to the right means: inside. */
const contains = (x: number, y: number) =>
  outlineSegments.reduce((inside, [ax, ay, bx, by]) => (ay > y !== by > y && x < ((bx - ax) * (y - ay)) / (by - ay) + ax ? !inside : inside), false);

export const INSIDE = Uint8Array.from({ length: count }, (_, i) => (contains(X(i), Y(i)) ? 1 : 0));
/** Which neighbouring cells have no wall between them. */
const openRight = Uint8Array.from({ length: count }, (_, i) => (i % COLS < COLS - 1 && nearest(X(i), Y(i), 1, 0, walls) > CELL ? 1 : 0));
const openDown = Uint8Array.from({ length: count }, (_, i) => (i < count - COLS && nearest(X(i), Y(i), 0, 1, walls) > CELL ? 1 : 0));

/** Adds what can be seen from a point, weighted by distance and direction. */
function shine(out: Field, [px, py]: Point, weight: (d: number, dx: number, dy: number) => number) {
  const reach = Float32Array.from({ length: ANGLES }, (_, a) => nearest(px, py, Math.cos((a / ANGLES) * TAU), Math.sin((a / ANGLES) * TAU), walls));
  for (let i = 0; i < count; i++) {
    if (!INSIDE[i]) continue;
    const [dx, dy] = [X(i) - px, Y(i) - py];
    const d = Math.hypot(dx, dy) || 1;
    const a = Math.round((Math.atan2(dy, dx) / TAU) * ANGLES + ANGLES) % ANGLES;
    if (d <= reach[a] + 3) out[i] += weight(d, dx / d, dy / d);
  }
}

/** Averages every cell with the neighbours it can see. */
function smooth(field: Field, rounds: number): Field {
  const out = field.slice();
  for (let round = 0; round < rounds; round++) {
    // Forwards and backwards in turn, so light crosses the room in one round.
    for (let n = 0; n < count; n++) {
      const i = round % 2 ? count - 1 - n : n;
      let sum = out[i];
      let parts = 1;
      if (openRight[i]) { sum += out[i + 1]; parts++; }
      if (i > 0 && openRight[i - 1]) { sum += out[i - 1]; parts++; }
      if (openDown[i]) { sum += out[i + COLS]; parts++; }
      if (i >= COLS && openDown[i - COLS]) { sum += out[i - COLS]; parts++; }
      out[i] = (sum / parts) * 0.997;
    }
  }
  return out;
}

/** Light that bounces: spreads like heat, but not through walls. */
function withScatter(field: Field, share: number): Field {
  const soft = smooth(field, 60);
  for (let i = 0; i < count; i++) field[i] += soft[i] * share;
  return field;
}

/** Several points per lamp give soft shadows. */
function lampField(lamps: readonly Point[]): Field {
  const field = new Float32Array(count);
  for (const [x, y] of lamps) {
    for (let p = 0; p < 9; p++) {
      const [r, angle] = [13 * Math.sqrt((p + 0.5) / 9), p * 2.39996];
      shine(field, [x + r * Math.cos(angle), y + r * Math.sin(angle)], (d) => 1 / (1 + (d / 95) ** 2) / 9);
    }
  }
  return withScatter(field, 0.55);
}

/** Daylight without sun: every window is a glowing surface. */
function skyField(): Field {
  const field = new Float32Array(count);
  for (const [ax, ay, bx, by] of WINDOWS) {
    const length = Math.hypot(bx - ax, by - ay);
    let [nx, ny] = [(ay - by) / length, (bx - ax) / length];
    if (!contains((ax + bx) / 2 + nx * 5, (ay + by) / 2 + ny * 5)) [nx, ny] = [-nx, -ny];
    for (let p = 0; p < 6; p++) {
      const t = (p + 0.5) / 6;
      shine(field, [ax + (bx - ax) * t + nx * 2, ay + (by - ay) * t + ny * 2], (d, dx, dy) =>
        (Math.max(0, dx * nx + dy * ny) * (length / 150)) / (1 + (d / 130) ** 2) / 6);
    }
  }
  return withScatter(field, 0.8);
}

/**
 * The patches of sun on the floor. A spot is lit if the way back to the sun
 * leads through a window, between sill and lintel: deep into the room in
 * winter, only to the window in summer.
 */
function sunField(azimuth: number, elevation: number): Field {
  const field = new Float32Array(count);
  const samples = 8;
  for (let sample = 0; sample < samples; sample++) {
    // Spread over the cell and a few degrees of sky: soft edges, no stairs.
    const offset = ((sample + 0.5) / samples - 0.5) * 3.2;
    const [shiftX, shiftY] = [(((sample * 0.618) % 1) - 0.5) * CELL, (((sample * 0.382 + 0.2) % 1) - 0.5) * CELL];
    const angle = (azimuth - NORTH + offset) * RAD;
    const [dx, dy] = [Math.sin(angle), -Math.cos(angle)];
    const slope = Math.tan((elevation + offset * 0.4) * RAD);
    for (let i = 0; i < count; i++) {
      if (!INSIDE[i]) continue;
      const [x, y] = [X(i) + shiftX, Y(i) + shiftY];
      const pane = nearest(x, y, dx, dy, WINDOWS);
      const height = pane * slope;
      if (height >= SILL && height <= LINTEL && nearest(x, y, dx, dy, walls) >= pane - 1) field[i] += 1 / samples;
    }
  }
  return withScatter(smooth(field, 2), 0.35);
}

/** 1 inside a room, fading out through its open doors. */
function roomField([rx, ry, w, d]: Rect): Field {
  const inRoom = (i: number) => INSIDE[i] && X(i) >= rx && X(i) <= rx + w && Y(i) >= ry && Y(i) <= ry + d;
  return smooth(Float32Array.from({ length: count }, (_, i) => (inRoom(i) ? 1 : 0)), 14);
}

const cache = new Map<string, Field>();
function once(key: string, make: () => Field): Field {
  let field = cache.get(key);
  if (!field) {
    // Forget old sun positions: a week of time travel has hundreds of them.
    if (cache.size > 90) for (const old of [...cache.keys()].filter((k) => k.startsWith('sun')).slice(0, 40)) cache.delete(old);
    cache.set(key, (field = make()));
  }
  return field;
}

export const fields = {
  has: (key: string) => cache.has(key),
  lamps: (key: string, lamps: readonly Point[]) => once(key, () => lampField(lamps)),
  sky: () => once('sky', skyField),
  sun: (azimuth: number, elevation: number) => once(`sun${azimuth}/${elevation}`, () => sunField(azimuth, elevation)),
  room: (name: string, rect: Rect) => once(`room/${name}`, () => roomField(rect)),
};

export const toLinear = (channel: number) => (channel / 255) ** 2.2;

/* Indexed by the square root: steps in the dark would be visible otherwise. */
const CURVE = Float32Array.from({ length: 2048 }, (_, i) => 255 * (i / 2047) ** (2 / 2.2));
const GRAIN = Float32Array.from({ length: 4096 }, () => Math.random() - 0.5);

/** Sums up all lights and writes a finished picture. */
export function expose(pixels: Uint8ClampedArray, layers: readonly Layer[], ground: readonly number[]): void {
  for (let i = 0, at = 0; i < count; i++, at += 4) {
    if (!INSIDE[i]) continue;
    let [r, g, b] = ground;
    for (const { field, rgb, level } of layers) {
      const amount = field[i] * level;
      r += amount * rgb[0];
      g += amount * rgb[1];
      b += amount * rgb[2];
    }
    const grain = GRAIN[(i * 7) & 4095];
    pixels[at] = CURVE[(Math.sqrt(1 - Math.exp(-r)) * 2047) | 0] + grain;
    pixels[at + 1] = CURVE[(Math.sqrt(1 - Math.exp(-g)) * 2047) | 0] + grain;
    pixels[at + 2] = CURVE[(Math.sqrt(1 - Math.exp(-b)) * 2047) | 0] + grain;
    pixels[at + 3] = 255;
  }
}

/** Colours the floor by room and blends that over the light by `share`. */
export function tint(pixels: Uint8ClampedArray, rooms: readonly { field: Field; rgb: readonly number[] }[], neutral: readonly number[], share: number): void {
  for (let i = 0, at = 0; i < count; i++, at += 4) {
    if (!INSIDE[i]) continue;
    for (let c = 0; c < 3; c++) {
      let sum = 1e-4;
      let value = neutral[c] * sum;
      for (const { field, rgb } of rooms) {
        sum += field[i];
        value += rgb[c] * field[i];
      }
      pixels[at + c] += (value / sum - pixels[at + c]) * share;
    }
  }
}
