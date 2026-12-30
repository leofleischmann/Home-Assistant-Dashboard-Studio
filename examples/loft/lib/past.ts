/** What lamps, temperatures and the sky did over the last day. */
import { useEffect, useState } from 'react';
import { getAppHass, kelvinToRgb, useEntityHistory, useHassReady, type HassEntity, type HistoryPoint, type Rgb } from '@ha';
import { ROOMS } from '../plan';

export type Lamp = { pct: number; rgb: Rgb };
/** Degrees; azimuth 90 = east, 180 = south. */
export type Sun = { azimuth: number; elevation: number };
type Step<T> = { t: number; v: T };

export const HOURS = 24;
const HOUR = 3_600_000;
const TEMPERATURES = ROOMS.map((room) => room.temperature);
const WARM: Rgb = [255, 169, 87];

export function lampOf(entity: HassEntity | undefined): Lamp {
  const { brightness, rgb_color, color_temp_kelvin } = entity?.attributes ?? {};
  if (entity?.state !== 'on') return { pct: 0, rgb: WARM };
  const rgb = Array.isArray(rgb_color) ? (rgb_color as unknown as Rgb) : typeof color_temp_kelvin === 'number' ? kelvinToRgb(color_temp_kelvin) : WARM;
  return { pct: typeof brightness === 'number' ? Math.max(1, Math.round(brightness / 2.55)) : 100, rgb };
}

/**
 * A lamp in the past is just on or off: Home Assistant never records
 * brightness or colour. So all of them glow alike in the model.
 */
const pastLamp = (entity: HassEntity): Lamp => ({ pct: entity.state === 'on' ? 60 : 0, rgb: [255, 196, 138] });

/** How much light the weather lets through. */
export const daylightOf = (condition: string | undefined) =>
  ({ sunny: 1, 'clear-night': 1, partlycloudy: 0.75, windy: 0.75, cloudy: 0.25, fog: 0.15 })[condition ?? ''] ?? 0.1;

/** The value that was valid at time `t`. */
export function valueAt<T>(steps: readonly Step<T>[] | undefined, t: number): T | undefined {
  let found: T | undefined;
  for (const step of steps ?? []) {
    if (step.t > t) break;
    found = step.v;
  }
  return found;
}

export type Past = { lamps: Record<string, Step<Lamp>[]>; temperatures: Record<string, HistoryPoint[]> };

/** `useEntityHistory` returns numbers. For "on" and "off" there is the REST API. */
export function usePast(): Past {
  const ready = useHassReady();
  const temperatures = useEntityHistory(TEMPERATURES, { hours: HOURS });
  const [lamps, setLamps] = useState<Past['lamps']>({});

  useEffect(() => {
    if (!ready) return;
    let gone = false;
    const load = async () => {
      const query = new URLSearchParams({ filter_entity_id: ROOMS.map((room) => room.light).join(','), end_time: new Date().toISOString(), no_attributes: '1' });
      const groups = (await getAppHass()?.callApi?.('GET', `history/period/${new Date(Date.now() - HOURS * HOUR).toISOString()}?${query}`)) as HassEntity[][] | undefined;
      if (gone || !Array.isArray(groups)) return;
      setLamps(Object.fromEntries(groups.filter((rows) => rows.length).map((rows) =>
        [rows[0].entity_id, rows.map((row) => ({ t: Date.parse(row.last_updated ?? row.last_changed), v: pastLamp(row) }))])));
    };
    const run = () => void load().catch((error) => console.warn('[Loft] no history', error));
    run();
    const timer = window.setInterval(run, 300_000);
    return () => {
      gone = true;
      window.clearInterval(timer);
    };
  }, [ready]);

  return { lamps, temperatures };
}

const RAD = Math.PI / 180;

/** Where the sun stood at any time; `sun.sun` only knows the present. Good to a few tenths of a degree. */
export function sunAt(time: number, latitude: number, longitude: number): Sun {
  const days = time / 86_400_000 - 10_957.5;
  const anomaly = (357.528 + 0.9856003 * days) * RAD;
  const ecliptic = (280.46 + 0.9856474 * days + 1.915 * Math.sin(anomaly) + 0.02 * Math.sin(2 * anomaly)) * RAD;
  const tilt = 23.439 * RAD;
  const ascension = Math.atan2(Math.cos(tilt) * Math.sin(ecliptic), Math.cos(ecliptic));
  const declination = Math.asin(Math.sin(tilt) * Math.sin(ecliptic));
  const hour = (280.46062 + 360.98564737 * days + longitude) * RAD - ascension;
  const lat = latitude * RAD;
  const elevation = Math.asin(Math.sin(lat) * Math.sin(declination) + Math.cos(lat) * Math.cos(declination) * Math.cos(hour));
  const azimuth = Math.atan2(-Math.sin(hour), Math.tan(declination) * Math.cos(lat) - Math.sin(lat) * Math.cos(hour));
  return { azimuth: (azimuth / RAD + 360) % 360, elevation: elevation / RAD };
}
