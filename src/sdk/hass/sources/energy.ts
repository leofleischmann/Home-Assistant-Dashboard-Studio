import { kwhPerUnit } from '../../format/units';
import type { HistoryPoint } from './history';
import { aggregateHistoryByDay, aggregateHistoryDelta, meterGrowth } from './history';

export type EnergyPeriod = 'today' | 'week' | 'month';

const HOUR_MS = 3_600_000;

/** Start timestamp (ms) for an energy aggregation period. */
export function energyPeriodStartMs(
  period: EnergyPeriod,
  now = new Date(),
): number {
  switch (period) {
    case 'today': {
      const start = new Date(now);
      start.setHours(0, 0, 0, 0);
      return start.getTime();
    }
    case 'week':
      // Full hours, as HA's statistics have no finer start.
      return Math.round(now.getTime() / HOUR_MS - 7 * 24) * HOUR_MS;
    case 'month': {
      const start = new Date(now);
      start.setDate(1);
      start.setHours(0, 0, 0, 0);
      return start.getTime();
    }
  }
}

/** Recorder window (hours) to cover a period with buffer. */
export function energyPeriodHours(
  period: EnergyPeriod,
  now = new Date(),
): number {
  switch (period) {
    case 'today': {
      const startMs = energyPeriodStartMs('today', now);
      const elapsed = Math.max(1, (now.getTime() - startMs) / HOUR_MS);
      return Math.ceil(elapsed) + 1;
    }
    case 'week':
      return 24 * 7 + 2;
    case 'month': {
      const startMs = energyPeriodStartMs('month', now);
      const elapsed = Math.max(1, (now.getTime() - startMs) / HOUR_MS);
      return Math.ceil(elapsed) + 2;
    }
  }
}

/**
 * Readings of a period, starting with the last one before it: what the meter
 * showed then is what the first reading inside the period has to be compared to.
 */
export function filterHistorySince(
  points: HistoryPoint[],
  sinceMs: number,
): HistoryPoint[] {
  let start = 0;
  while (start + 1 < points.length && points[start + 1].t <= sinceMs) start += 1;
  return points.slice(start);
}

/** Meter readings in kWh, whatever unit the sensor reports. */
export function readingsInKwh(points: HistoryPoint[], unit: string | undefined): HistoryPoint[] {
  const factor = kwhPerUnit(unit);
  return factor === 1 ? points : points.map(({ t, v }) => ({ t, v: v * factor }));
}

/**
 * Extend hourly totals with the recorder history of the hours since — HA only
 * adds an hour to the statistics once it is over. Uses the growth, as the total
 * and the reading of the meter differ after a reset.
 */
export function continueTotals(
  totals: HistoryPoint[],
  recent: HistoryPoint[],
): HistoryPoint[] {
  const last = totals[totals.length - 1];
  const out = [...totals];
  let total = last.v;
  let previous: HistoryPoint | undefined;
  for (const point of recent) {
    if (point.t > last.t) {
      if (previous) total += meterGrowth(previous.v, point.v);
      out.push({ t: point.t, v: total });
    }
    previous = point;
  }
  return out;
}

/** kWh consumed in a period from cumulative energy sensor history. */
export function computeEnergyKwh(
  points: HistoryPoint[] | undefined,
  period: EnergyPeriod,
  now = new Date(),
): number | undefined {
  if (!points?.length) return undefined;
  const sinceMs = energyPeriodStartMs(period, now);
  const slice = filterHistorySince(points, sinceMs);
  if (slice.length < 2) return 0;
  return aggregateHistoryDelta(slice);
}

/** Daily kWh totals for charting (YYYY-MM-DD -> kWh). */
export function energyDailySeries(
  points: HistoryPoint[] | undefined,
  period: EnergyPeriod,
  now = new Date(),
): HistoryPoint[] {
  if (!points?.length) return [];
  const sinceMs = energyPeriodStartMs(period, now);
  const slice = filterHistorySince(points, sinceMs);
  const byDay = aggregateHistoryByDay(slice);
  return Object.entries(byDay)
    .sort(([a], [b]) => a.localeCompare(b))
    .map(([day, v]) => ({ t: new Date(`${day}T12:00:00`).getTime(), v }));
}

export function energyPeriodLabel(period: EnergyPeriod): string {
  switch (period) {
    case 'today':
      return 'Heute';
    case 'week':
      return '7 Tage';
    case 'month':
      return 'Monat';
  }
}
