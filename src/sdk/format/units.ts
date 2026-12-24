import type { HassEntity } from '../hass/types';
import { toNumber } from './internal';
import { isAvailable } from './entity';

/** German-formatted number, or "–" if not a number. */
export function num(
  value: string | number | undefined,
  maximumFractionDigits = 1,
): string {
  const n = toNumber(value);
  if (n === undefined) return '–';
  return n.toLocaleString('de-DE', { maximumFractionDigits });
}

/** German Euro formatting. */
export function euro(value: string | number | undefined): string {
  const n = toNumber(value);
  if (n === undefined) return '–';
  return n.toLocaleString('de-DE', { style: 'currency', currency: 'EUR' });
}

/** Numeric value of an entity's state, or undefined. */
export function stateNumber(entity?: HassEntity): number | undefined {
  return isAvailable(entity) ? toNumber(entity.state) : undefined;
}

/** Temperature with unit (default °C). */
export function temp(
  value: string | number | undefined,
  unit = '°C',
): string {
  const n = toNumber(value);
  if (n === undefined) return '–';
  return `${num(n, 1)} ${unit}`;
}

/** Percentage value. */
export function pct(value: string | number | undefined): string {
  const n = toNumber(value);
  if (n === undefined) return '–';
  return `${num(n, 0)} %`;
}

/** The units HA allows for power sensors. Case matters: mW is not MW. */
const WATTS_PER_UNIT: Record<string, number> = {
  mW: 1e-3,
  W: 1,
  kW: 1e3,
  MW: 1e6,
  GW: 1e9,
  TW: 1e12,
  'BTU/h': 0.29307107,
};

/** Power in watts as a number, whatever unit the sensor reports, e.g. "kW". */
export function toWatts(value: string | number | undefined, unit?: string): number | undefined {
  const n = toNumber(value);
  return n === undefined ? undefined : n * (WATTS_PER_UNIT[unit ?? 'W'] ?? 1);
}

/** Power in watts. Pass the sensor's unit if it may be another one, e.g. "kW". */
export function power(value: string | number | undefined, unit?: string): string {
  const watts = toWatts(value, unit);
  if (watts === undefined) return '–';
  return `${num(watts, 0)} W`;
}

const KWH_PER_JOULE = 1 / 3_600_000;
const KWH_PER_CALORIE = 4.184 * KWH_PER_JOULE;

/** The units HA allows for energy sensors. Case matters: mWh is not MWh. */
const KWH_PER_UNIT: Record<string, number> = {
  mWh: 1e-6,
  Wh: 1e-3,
  kWh: 1,
  MWh: 1e3,
  GWh: 1e6,
  TWh: 1e9,
  J: KWH_PER_JOULE,
  kJ: 1e3 * KWH_PER_JOULE,
  MJ: 1e6 * KWH_PER_JOULE,
  GJ: 1e9 * KWH_PER_JOULE,
  cal: KWH_PER_CALORIE,
  kcal: 1e3 * KWH_PER_CALORIE,
  Mcal: 1e6 * KWH_PER_CALORIE,
  Gcal: 1e9 * KWH_PER_CALORIE,
  thm: 1.054804e8 * KWH_PER_JOULE,
};

/** Factor from a sensor's unit to kWh; 1 if the unit is missing or not energy. */
export function kwhPerUnit(unit: string | undefined): number {
  return KWH_PER_UNIT[unit ?? 'kWh'] ?? 1;
}

/** Energy in kWh. Pass the sensor's unit if it may be another one, e.g. "Wh". */
export function energy(value: string | number | undefined, unit?: string): string {
  const n = toNumber(value);
  if (n === undefined) return '–';
  return `${num(n * kwhPerUnit(unit), 2)} kWh`;
}

/** Atmospheric pressure in hPa (or custom unit). */
export function pressure(value: string | number | undefined, unit = 'hPa'): string {
  const n = toNumber(value);
  if (n === undefined) return '–';
  return `${num(n, 0)} ${unit}`;
}

/** Distance, e.g. device_tracker proximity. */
export function distance(value: string | number | undefined, unit = 'km'): string {
  const n = toNumber(value);
  if (n === undefined) return '–';
  return `${num(n, 1)} ${unit}`;
}

/** Speed, e.g. wind or vehicle velocity. */
export function speed(value: string | number | undefined, unit = 'km/h'): string {
  const n = toNumber(value);
  if (n === undefined) return '–';
  return `${num(n, 0)} ${unit}`;
}

/** Byte size with SI steps (B, KB, MB, GB, TB). */
export function bytes(value: string | number | undefined): string {
  const n = toNumber(value);
  if (n === undefined) return '–';
  const units = ['B', 'KB', 'MB', 'GB', 'TB'] as const;
  let scaled = Math.max(0, n);
  let unitIndex = 0;
  while (scaled >= 1024 && unitIndex < units.length - 1) {
    scaled /= 1024;
    unitIndex++;
  }
  const digits = unitIndex === 0 ? 0 : scaled >= 100 ? 0 : scaled >= 10 ? 1 : 2;
  return `${num(scaled, digits)} ${units[unitIndex]}`;
}

/** Light brightness: 0–255 or percent string -> display percent. */
export function brightness(value: string | number | undefined): string {
  const n = toNumber(value);
  if (n === undefined) return '–';
  const pctVal = n <= 1 ? Math.round(n * 100) : n <= 100 ? Math.round(n) : Math.round((n / 255) * 100);
  return `${pctVal} %`;
}

/** Color temperature: mired or Kelvin -> Kelvin display. */
export function colorTemp(value: string | number | undefined): string {
  const n = toNumber(value);
  if (n === undefined) return '–';
  const kelvin = n > 1000 ? Math.round(n) : Math.round(1_000_000 / n);
  return `${kelvin} K`;
}
