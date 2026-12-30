import type { HassEntity } from '../types';

export type Rgb = readonly [number, number, number];

/** Shown for a lamp that is on but does not say in which colour. */
const WARM_WHITE: Rgb = [255, 214, 170];

const channel = (value: number): number => Math.max(0, Math.min(255, Math.round(value)));

/** Colour of white light at a colour temperature (Tanner Helland's approximation). */
export function kelvinToRgb(kelvin: number): Rgb {
  const t = Math.max(1_000, Math.min(12_000, kelvin)) / 100;
  return [
    t <= 66 ? 255 : channel(329.698727446 * (t - 60) ** -0.1332047592),
    channel(t <= 66 ? 99.4708025861 * Math.log(t) - 161.1195681661 : 288.1221695283 * (t - 60) ** -0.0755148492),
    t >= 66 ? 255 : t <= 19 ? 0 : channel(138.5177312231 * Math.log(t - 10) - 305.0447927307),
  ];
}

/** CSS gradient from warm to cold, with the real colours as stops. */
export function kelvinGradient(min: number, max: number, steps = 6): string {
  const stops = Array.from({ length: steps }, (_, i) => {
    const ratio = i / (steps - 1);
    return `rgb(${kelvinToRgb(min + (max - min) * ratio).join(' ')}) ${Math.round(ratio * 100)}%`;
  });
  return `linear-gradient(90deg, ${stops.join(', ')})`;
}

export function lightKelvin(entity: HassEntity | undefined): number | undefined {
  const { color_temp_kelvin: kelvin, color_temp: mired } = entity?.attributes ?? {};
  if (typeof kelvin === 'number') return kelvin;
  return typeof mired === 'number' && mired > 0 ? Math.round(1_000_000 / mired) : undefined;
}

export function lightRgb(entity: HassEntity | undefined): Rgb | undefined {
  const rgb = entity?.attributes.rgb_color;
  if (!Array.isArray(rgb) || rgb.length < 3 || !rgb.every((n) => typeof n === 'number')) return undefined;
  return [channel(rgb[0]), channel(rgb[1]), channel(rgb[2])];
}

/** The colour a lamp has right now: its own, else from its temperature. */
export function lightColor(entity: HassEntity | undefined): Rgb {
  const kelvin = lightKelvin(entity);
  return lightRgb(entity) ?? (kelvin === undefined ? WARM_WHITE : kelvinToRgb(kelvin));
}
