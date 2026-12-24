import { hassStore } from '../stores/hassStore';
import type { HistoryPoint } from './history';

const HOUR_MS = 3_600_000;

/**
 * HA keeps min/max/mean for measurements (temperature, power, …) and the growth
 * for counters (energy, gas, water, …) — so a sensor has one or the other.
 */
export type EntityStatistics = {
  min?: number;
  max?: number;
  mean?: number;
  /** How much a counter grew during the period, e.g. the kWh used. */
  sum?: number;
  unit?: string;
};

type StatisticRow = {
  start: number;
  end: number;
  mean?: number | null;
  min?: number | null;
  max?: number | null;
  change?: number | null;
  sum?: number | null;
};

function statisticsPeriod(days: number): 'hour' | 'day' {
  return days <= 7 ? 'hour' : 'day';
}

function parseStatisticsResponse(
  data: unknown,
  entityIds: string[],
): Record<string, EntityStatistics> {
  if (!data || typeof data !== 'object' || Array.isArray(data)) return {};

  const record = data as Record<string, StatisticRow[]>;
  const out: Record<string, EntityStatistics> = {};

  for (const entityId of entityIds) {
    const rows = record[entityId];
    if (!rows?.length) continue;

    let min = Infinity;
    let max = -Infinity;
    let meanSum = 0;
    let meanCount = 0;
    let change = 0;
    let hasChange = false;

    for (const row of rows) {
      if (row.min != null && row.min < min) min = row.min;
      if (row.max != null && row.max > max) max = row.max;
      if (row.mean != null) {
        meanSum += row.mean;
        meanCount += 1;
      }
      if (row.change != null) {
        change += row.change;
        hasChange = true;
      }
    }

    if (meanCount === 0 && !hasChange) continue;

    out[entityId] = {
      min: Number.isFinite(min) ? min : undefined,
      max: Number.isFinite(max) ? max : undefined,
      mean: meanCount > 0 ? meanSum / meanCount : undefined,
      sum: hasChange ? change : undefined,
    };
  }

  return out;
}

/** Load recorder statistics for the last N days via HA WebSocket API. */
export async function fetchEntityStatistics(
  entityIds: string[],
  days = 7,
): Promise<Record<string, EntityStatistics>> {
  if (entityIds.length === 0) return {};

  const connection = hassStore.getHass()?.connection;
  if (!connection) return {};

  const end = new Date();
  const start = new Date(end.getTime() - days * 86_400_000);

  const data = await connection.sendMessagePromise({
    type: 'recorder/statistics_during_period',
    start_time: start.toISOString(),
    end_time: end.toISOString(),
    statistic_ids: entityIds,
    period: statisticsPeriod(days),
    types: ['mean', 'min', 'max', 'change'],
  });

  return parseStatisticsResponse(data, entityIds);
}

/**
 * Running total of counters at the end of every hour since `sinceMs`, starting
 * with the hour before it. Comes from the long-term statistics, which HA never
 * purges (history: 10 days by default), and continues across meter resets.
 */
export async function fetchCounterTotals(
  entityIds: string[],
  sinceMs: number,
): Promise<Record<string, HistoryPoint[]>> {
  const connection = hassStore.getHass()?.connection;
  if (!connection || entityIds.length === 0) return {};

  const data = await connection.sendMessagePromise<Record<string, StatisticRow[]>>({
    type: 'recorder/statistics_during_period',
    start_time: new Date(sinceMs - HOUR_MS).toISOString(),
    statistic_ids: entityIds,
    period: 'hour',
    types: ['sum'],
  });

  return Object.fromEntries(
    Object.entries(data).map(([entityId, rows]) => [
      entityId,
      rows.flatMap((row) => (row.sum == null ? [] : [{ t: row.end, v: row.sum }])),
    ]),
  );
}
