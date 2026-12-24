import { useCallback, useEffect, useMemo } from 'react';
import type { KnownEntityId } from '../entityId';
import { counterTotalsCache } from '../sources/cachedRest';
import type { HistoryPoint } from '../sources/history';
import type { EnergyPeriod } from '../sources/energy';
import {
  computeEnergyKwh,
  continueTotals,
  energyDailySeries,
  energyPeriodHours,
  energyPeriodStartMs,
  readingsInKwh,
} from '../sources/energy';
import { useTime } from './app';
import { useEntityAttribute } from './entity';
import { useHassReady } from './ready';
import { useEntityHistory, useEntityHistoryPending } from './rest';
import { EMPTY_REST_RECORD, useSharedRestSubscribe } from './restStore';

export interface UseEnergyOptions {
  period?: EnergyPeriod;
  refreshMs?: number;
}

export interface UseEnergyResult {
  /** Consumption in kWh for the selected period. */
  kwh: number | undefined;
  loading: boolean;
  period: EnergyPeriod;
  /**
   * What the calculation is based on, in kWh: HA's running total per hour, or the
   * meter states from the history for sensors without statistics.
   */
  points: HistoryPoint[];
  /** Daily kWh totals (for charts). */
  daily: HistoryPoint[];
}

const EMPTY_HISTORY_POINTS: HistoryPoint[] = [];

/** History to load on top of the hourly totals, which lag up to an hour or so. */
const RECENT_HOURS = 3;

/** Hourly totals of one counter; inactive without an entity id. */
function useCounterTotals(
  entityId: string,
  sinceMs: number,
  refreshMs: number,
): { points: HistoryPoint[]; loading: boolean } {
  const active = useHassReady() && Boolean(entityId);

  const subscribe = useCallback(
    (listener: () => void) =>
      counterTotalsCache.subscribe([entityId], sinceMs, refreshMs, listener),
    [entityId, sinceMs, refreshMs],
  );
  const getTotals = useCallback(
    () => counterTotalsCache.getSnapshot([entityId], sinceMs),
    [entityId, sinceMs],
  );
  const getLoaded = useCallback(
    () => counterTotalsCache.isLoaded([entityId], sinceMs),
    [entityId, sinceMs],
  );

  const totals: Record<string, HistoryPoint[]> = useSharedRestSubscribe(
    active,
    subscribe,
    getTotals,
    EMPTY_REST_RECORD,
  );
  const loaded = useSharedRestSubscribe(active, subscribe, getLoaded, false);
  return { points: totals[entityId] ?? EMPTY_HISTORY_POINTS, loading: active && !loaded };
}

/**
 * Energy consumption in kWh from a cumulative sensor (kWh, Wh, MWh, MJ, …).
 *
 *   const today = useEnergy('sensor.strom_energy', { period: 'today' });
 *   <Stat label="Heute" value={energy(today.kwh)} />
 *
 * Uses HA's long-term statistics, so the numbers match its energy dashboard.
 * Sensors without a `state_class` have none: they fall back to the recorder
 * history, which HA keeps for 10 days by default.
 */
export function useEnergy(
  entityId: KnownEntityId,
  options: UseEnergyOptions = {},
): UseEnergyResult {
  const { period = 'today', refreshMs = 300_000 } = options;
  const now = useTime(60_000);
  const totals = useCounterTotals(
    entityId,
    energyPeriodStartMs(period, now),
    refreshMs,
  );
  const useTotals = totals.loading || totals.points.length > 0;
  const hours = useMemo(
    () => (useTotals ? RECENT_HOURS : energyPeriodHours(period, now)),
    [useTotals, period, now],
  );

  const entityIds = entityId ? [entityId] : [];
  const history = useEntityHistory(entityIds, { hours, refreshMs });
  const historyPending = useEntityHistoryPending(entityIds, { hours, refreshMs });
  const pending = totals.loading || historyPending;
  const readings = entityId ? (history[entityId] ?? EMPTY_HISTORY_POINTS) : EMPTY_HISTORY_POINTS;
  const unit = useEntityAttribute<string>(entityId, 'unit_of_measurement');
  const points = useMemo(() => {
    if (totals.loading) return EMPTY_HISTORY_POINTS;
    const all = totals.points.length > 0 ? continueTotals(totals.points, readings) : readings;
    return readingsInKwh(all, unit);
  }, [totals.loading, totals.points, readings, unit]);

  const kwh = useMemo(
    () => computeEnergyKwh(points, period, now),
    [points, period, now],
  );

  const daily = useMemo(
    () => energyDailySeries(points, period, now),
    [points, period, now],
  );

  useEffect(() => {
    if (pending || kwh === undefined) return;
  }, [entityId, period, kwh, pending, points.length]);

  return {
    kwh,
    loading: pending,
    period,
    points,
    daily,
  };
}

export type { EnergyPeriod };
export {
  computeEnergyKwh,
  energyDailySeries,
  energyPeriodHours,
  energyPeriodLabel,
  energyPeriodStartMs,
} from '../sources/energy';
