import { hassStore } from '../stores/hassStore';

export type HistoryPoint = { t: number; v: number };

type HistoryRow = {
  entity_id?: string;
  state: string;
  last_changed?: string;
  last_updated?: string;
};

const DEFAULT_MAX_POINTS = 600;

/**
 * Thin out long histories without losing peaks: the lowest and the highest
 * reading of every stretch stay, plus the first and last one overall.
 */
function downsample(points: HistoryPoint[], maxPoints: number): HistoryPoint[] {
  if (points.length <= maxPoints) return points;
  const inner = points.length - 2;
  const stretches = Math.max(1, Math.floor((maxPoints - 2) / 2));
  const out = [points[0]];
  for (let i = 0; i < stretches; i += 1) {
    const from = 1 + Math.floor((i * inner) / stretches);
    const to = 1 + Math.floor(((i + 1) * inner) / stretches);
    let low = from;
    let high = from;
    for (let j = from + 1; j < to; j += 1) {
      if (points[j].v < points[low].v) low = j;
      if (points[j].v > points[high].v) high = j;
    }
    out.push(points[Math.min(low, high)]);
    if (low !== high) out.push(points[Math.max(low, high)]);
  }
  out.push(points[points.length - 1]);
  return out;
}

function parseRestHistory(
  data: unknown,
  maxPoints = DEFAULT_MAX_POINTS,
): Record<string, HistoryPoint[]> {
  if (!Array.isArray(data)) return {};
  const out: Record<string, HistoryPoint[]> = {};

  for (const group of data) {
    if (!Array.isArray(group) || group.length === 0) continue;
    const entityId = (group[0] as HistoryRow).entity_id;
    if (!entityId) continue;

    const points: HistoryPoint[] = [];
    for (const row of group as HistoryRow[]) {
      const v = Number.parseFloat(row.state);
      if (!Number.isFinite(v)) continue;
      const ts = row.last_changed ?? row.last_updated;
      if (!ts) continue;
      points.push({ t: new Date(ts).getTime(), v });
    }
    if (points.length > 0) {
      out[entityId] = downsample(points, maxPoints);
    }
  }
  return out;
}

/** Load recorder history via HA REST API (panel + dev via callApi). */
export async function fetchEntityHistory(
  entityIds: string[],
  hours = 24,
  maxPoints = DEFAULT_MAX_POINTS,
): Promise<Record<string, HistoryPoint[]>> {
  if (entityIds.length === 0) return {};

  const end = new Date();
  const start = new Date(end.getTime() - hours * 3_600_000);
  const q = new URLSearchParams({
    filter_entity_id: entityIds.join(','),
    end_time: end.toISOString(),
    minimal_response: '1',
    no_attributes: '1',
    significant_changes_only: '1',
  });
  const path = `history/period/${start.toISOString()}?${q.toString()}`;

  const callApi = hassStore.getHass()?.callApi;
  if (typeof callApi !== 'function') return {};

  const data = await callApi('GET', path);
  return parseRestHistory(data, maxPoints);
}

/**
 * What a meter counted between two readings, by the rule of HA's statistics:
 * a drop of more than 10 % is a reset to zero, a smaller one is just noise
 * that the next readings make up for.
 */
export function meterGrowth(previous: number, value: number): number {
  const reset = previous > 0 && value < 0.9 * previous;
  return reset ? Math.max(0, value) : value - previous;
}

/** What a meter counted over all points (energy/consumption sensors). */
export function aggregateHistoryDelta(points: HistoryPoint[]): number {
  let total = 0;
  for (let i = 1; i < points.length; i += 1) {
    total += meterGrowth(points[i - 1].v, points[i].v);
  }
  return total;
}

/** Local calendar day, YYYY-MM-DD. */
function localDay(ms: number): string {
  const date = new Date(ms);
  const pad = (n: number) => String(n).padStart(2, '0');
  return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}`;
}

/** Daily consumption sums keyed by local day, YYYY-MM-DD. */
export function aggregateHistoryByDay(
  points: HistoryPoint[],
): Record<string, number> {
  if (points.length < 2) return {};

  const out: Record<string, number> = {};
  for (let i = 1; i < points.length; i += 1) {
    const delta = meterGrowth(points[i - 1].v, points[i].v);
    if (delta === 0) continue;
    // Consumed before the reading: one at midnight still belongs to the old day.
    const day = localDay(points[i].t - 1);
    out[day] = (out[day] ?? 0) + delta;
  }
  return out;
}

/** Total or per-day aggregation helper for energy history. */
export function aggregateHistory(
  points: HistoryPoint[],
  mode: 'total' | 'daily' = 'total',
): number | Record<string, number> {
  return mode === 'daily'
    ? aggregateHistoryByDay(points)
    : aggregateHistoryDelta(points);
}
