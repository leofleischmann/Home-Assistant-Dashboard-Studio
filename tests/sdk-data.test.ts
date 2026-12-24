import { beforeAll, describe, expect, it } from 'vitest';
import { hassStore } from '../src/sdk/hass/stores/hassStore';
import { registryStore } from '../src/sdk/hass/stores/registryStore';
import type { AppHass } from '../src/sdk/hass/types';
import { energy } from '../src/sdk/format';
import { filterEntities } from '../src/sdk/hass/sources/entityFilter';
import {
  aggregateHistoryByDay,
  aggregateHistoryDelta,
  fetchEntityHistory,
  type HistoryPoint,
} from '../src/sdk/hass/sources/history';
import { fetchCounterTotals, fetchEntityStatistics } from '../src/sdk/hass/sources/statistics';
import {
  computeEnergyKwh,
  continueTotals,
  energyDailySeries,
  energyPeriodStartMs,
  readingsInKwh,
} from '../src/sdk/hass/sources/energy';

type Message = { type: string; [key: string]: unknown };

/** Connect the store to a fake HA; returns the messages it receives. */
function connect(reply: (message: Message) => unknown, states = {}): Message[] {
  const sent: Message[] = [];
  hassStore.setHass({
    states,
    callService: async () => undefined,
    connection: {
      sendMessagePromise: async (message: Message) => {
        sent.push(message);
        return reply(message);
      },
    },
  } as unknown as AppHass);
  return sent;
}

const at = (iso: string) => new Date(iso).getTime();
const HOUR = 3_600_000;

beforeAll(() => {
  process.env.TZ = 'Europe/Berlin';
  expect(new Date('2026-07-01T00:00:00Z').getHours()).toBe(2);
});

describe('area filter', () => {
  it('finds entities whose area is set on the device', async () => {
    const rows: Record<string, unknown[]> = {
      'config/entity_registry/list': [
        { entity_id: 'light.direct', area_id: 'kitchen', device_id: null },
        { entity_id: 'light.device', area_id: null, device_id: 'dev1' },
        // The entity's own area wins over the one of its device.
        { entity_id: 'light.moved', area_id: 'hall', device_id: 'dev1' },
        { entity_id: 'light.nowhere', area_id: null, device_id: 'dev2' },
      ],
      'config/device_registry/list': [
        { id: 'dev1', area_id: 'kitchen' },
        { id: 'dev2', area_id: null },
      ],
      'config/area_registry/list': [{ area_id: 'kitchen', name: 'Küche' }],
      'config/label_registry/list': [],
    };
    const ids = ['light.direct', 'light.device', 'light.moved', 'light.nowhere'];
    const states = Object.fromEntries(
      ids.map((entity_id) => [entity_id, { entity_id, state: 'on', attributes: {} }]),
    );
    connect((message) => rows[message.type], states);

    const loaded = new Promise<void>((done) => registryStore.subscribe(done));
    registryStore.ensureLoaded();
    await loaded;

    const found = filterEntities(hassStore.getAllEntities(), { areaId: 'kitchen' });
    expect(found.map((e) => e.entity_id)).toEqual(['light.direct', 'light.device']);
  });
});

describe('fetchEntityStatistics', () => {
  it('reports the growth of a counter instead of adding up its readings', async () => {
    connect(() => ({
      'sensor.energy': [
        { start: 0, end: 1, mean: null, min: null, max: null, sum: 100, change: 4 },
        { start: 1, end: 2, mean: null, min: null, max: null, sum: 110, change: 6 },
      ],
    }));
    expect(await fetchEntityStatistics(['sensor.energy'])).toEqual({
      'sensor.energy': { min: undefined, max: undefined, mean: undefined, sum: 10 },
    });
  });

  it('keeps min, max and mean of measurements', async () => {
    const sent = connect(() => ({
      'sensor.temp': [
        { start: 0, end: 1, mean: 20, min: 18, max: 21, change: null },
        { start: 1, end: 2, mean: 22, min: 19, max: 25, change: null },
      ],
      'sensor.empty': [],
    }));
    expect(await fetchEntityStatistics(['sensor.temp', 'sensor.empty'])).toEqual({
      'sensor.temp': { min: 18, max: 25, mean: 21, sum: undefined },
    });
    expect(sent[0].types).toContain('change');
  });
});

describe('daily consumption', () => {
  it('uses local days, not UTC days', () => {
    const points = [
      { t: at('2026-07-10T00:30:00+02:00'), v: 100 },
      { t: at('2026-07-10T01:00:00+02:00'), v: 103 },
    ];
    expect(aggregateHistoryByDay(points)).toEqual({ '2026-07-10': 3 });
  });

  it('counts consumption up to midnight for the day that ends', () => {
    const points = [
      { t: at('2026-07-10T23:00:00+02:00'), v: 100 },
      { t: at('2026-07-11T00:00:00+02:00'), v: 102 },
      { t: at('2026-07-11T01:00:00+02:00'), v: 103 },
    ];
    expect(aggregateHistoryByDay(points)).toEqual({ '2026-07-10': 2, '2026-07-11': 1 });
  });
});

describe('energy since midnight', () => {
  const now = new Date('2026-07-10T14:00:00+02:00');
  const readings = [
    { t: at('2026-07-09T18:00:00+02:00'), v: 98 },
    { t: at('2026-07-09T23:50:00+02:00'), v: 100 },
    { t: at('2026-07-10T06:00:00+02:00'), v: 103 },
    { t: at('2026-07-10T12:00:00+02:00'), v: 104 },
  ];

  it('includes what was used before the first reading of the day', () => {
    expect(computeEnergyKwh(readings, 'today', now)).toBe(4);
    expect(energyDailySeries(readings, 'today', now).map((day) => day.v)).toEqual([4]);
  });

  it('never drops when another reading arrives', () => {
    const values = [2, 3, 4].map((n) => computeEnergyKwh(readings.slice(0, n), 'today', now));
    expect(values).toEqual([0, 3, 4]);
  });

  it('starts at a reading taken exactly at midnight', () => {
    const midnight = { t: at('2026-07-10T00:00:00+02:00'), v: 101 };
    const all = [readings[0], readings[1], midnight, readings[2], readings[3]];
    expect(computeEnergyKwh(all, 'today', now)).toBe(3);
  });

  it('works without a reading from before midnight', () => {
    expect(computeEnergyKwh(readings.slice(2), 'today', now)).toBe(1);
  });
});

describe('meters that go backwards', () => {
  const read = (...values: number[]) => values.map((v, i) => ({ t: i + 1, v }));

  it('does not count noise twice', () => {
    // Some meters jitter, or start with a slightly older value after a restart.
    expect(aggregateHistoryDelta(read(100, 101, 100.9, 101))).toBeCloseTo(1);
    const totals = continueTotals([{ t: 1, v: 50 }], read(100, 101, 100.9, 101));
    expect(totals[totals.length - 1].v).toBeCloseTo(51);
  });

  it('starts over at zero after a reset, like HA', () => {
    expect(aggregateHistoryDelta(read(100, 101, 2, 3))).toBeCloseTo(4);
  });

  it('nets a meter that also counts what is fed in', () => {
    expect(aggregateHistoryDelta(read(-5, -5.2, -4))).toBeCloseTo(1);
  });
});

describe('energy units', () => {
  const readings = [
    { t: 1, v: 1000 },
    { t: 2, v: 2500 },
  ];
  const kwh = (unit?: string) => aggregateHistoryDelta(readingsInKwh(readings, unit));

  it('converts every unit HA allows for energy sensors', () => {
    expect(kwh('Wh')).toBeCloseTo(1.5);
    expect(kwh('MWh')).toBeCloseTo(1_500_000);
    // Not a typo: HA has milliwatt hours, too.
    expect(kwh('mWh')).toBeCloseTo(0.0015);
    expect(kwh('MJ')).toBeCloseTo(416.667, 2);
    expect(kwh('Gcal')).toBeCloseTo(1_743_333.333, 2);
    expect(kwh('thm')).toBeCloseTo(43_950.167, 2);
  });

  it('leaves kWh and unknown units alone', () => {
    expect(readingsInKwh(readings, 'kWh')).toBe(readings);
    expect(readingsInKwh(readings, 'm³')).toBe(readings);
    expect(readingsInKwh(readings, undefined)).toBe(readings);
  });

  it('formats a meter reading in kWh', () => {
    expect(energy('160500', 'Wh')).toBe('160,5 kWh');
    expect(energy('12.3')).toBe('12,3 kWh');
    expect(energy('unavailable', 'Wh')).toBe('–');
  });
});

describe('long histories', () => {
  /** History of one sensor, one reading every 30 s. */
  async function load(values: number[]): Promise<HistoryPoint[]> {
    const rows = values.map((v, i) => ({
      entity_id: 'sensor.a',
      state: String(v),
      last_changed: new Date(1e12 + i * 30_000).toISOString(),
    }));
    hassStore.setHass({ states: {}, callApi: async () => [rows] } as unknown as AppHass);
    return (await fetchEntityHistory(['sensor.a']))['sensor.a'];
  }

  it('keeps short peaks and dips', async () => {
    const values = Array.from({ length: 2880 }, () => 100);
    values[700] = 3000;
    values[1501] = 2500;
    values[2222] = -50;
    const points = await load(values);
    expect(points.length).toBeLessThanOrEqual(600);
    for (const v of [3000, 2500, -50]) expect(points.map((p) => p.v)).toContain(v);
  });

  it('keeps order, first and last reading', async () => {
    const points = await load(Array.from({ length: 5000 }, (_, i) => Math.sin(i / 7)));
    expect(points[0].t).toBe(1e12);
    expect(points[points.length - 1].t).toBe(1e12 + 4999 * 30_000);
    expect(points.every((p, i) => i === 0 || p.t > points[i - 1].t)).toBe(true);
  });

  it('does not change the consumption of a meter, even across a reset', async () => {
    const values = Array.from({ length: 5000 }, (_, i) => (i < 3333 ? 200 + i : i - 3333));
    const points = await load(values);
    expect(aggregateHistoryDelta(points)).toBe(3332 + 1666);
  });

  it('leaves short histories untouched', async () => {
    expect((await load([1, 2, 3])).map((p) => p.v)).toEqual([1, 2, 3]);
  });
});

describe('weekly energy', () => {
  const now = new Date('2026-07-10T14:20:00+02:00');

  it('starts at a full hour, like the statistics', () => {
    expect(energyPeriodStartMs('week', now)).toBe(at('2026-07-03T14:00:00+02:00'));
    const later = new Date('2026-07-10T14:40:00+02:00');
    expect(energyPeriodStartMs('week', later)).toBe(at('2026-07-03T15:00:00+02:00'));
  });

  it('splits the days exactly at midnight, even with a car charging', () => {
    // 11 kW from 23:00 to 01:00, otherwise 0.5 kW.
    const start = energyPeriodStartMs('week', now);
    const totals: HistoryPoint[] = [{ t: start, v: 0 }];
    for (let t = start; t < at('2026-07-10T14:00:00+02:00'); t += HOUR) {
      const hour = new Date(t).getHours();
      const last = totals[totals.length - 1];
      totals.push({ t: t + HOUR, v: last.v + (hour === 23 || hour === 0 ? 11 : 0.5) });
    }
    const days = energyDailySeries(totals, 'week', now).map((day) => day.v);
    expect(days).toEqual([15.5, 33, 33, 33, 33, 33, 33, 17.5]);
    expect(computeEnergyKwh(totals, 'week', now)).toBe(231);
  });
});

describe('monthly energy', () => {
  const monthStart = at('2026-07-01T00:00:00+02:00');
  const now = new Date('2026-07-28T12:20:00+02:00');

  it('loads long-term statistics from the start of the month', async () => {
    const sent = connect(() => ({
      'sensor.energy': [
        { start: monthStart - HOUR, end: monthStart, sum: 500 },
        { start: monthStart, end: monthStart + HOUR, sum: 501.5 },
        { start: monthStart + HOUR, end: monthStart + 2 * HOUR, sum: null },
      ],
    }));
    expect(await fetchCounterTotals(['sensor.energy'], monthStart)).toEqual({
      'sensor.energy': [
        { t: monthStart, v: 500 },
        { t: monthStart + HOUR, v: 501.5 },
      ],
    });
    expect(sent[0]).toMatchObject({
      type: 'recorder/statistics_during_period',
      start_time: new Date(monthStart - HOUR).toISOString(),
      period: 'hour',
      types: ['sum'],
    });
  });

  it('covers the whole month including the running hour', () => {
    // 0.5 kWh per hour since the start of the month, hourly totals until 12:00.
    const hours = (at('2026-07-28T12:00:00+02:00') - monthStart) / HOUR;
    const totals: HistoryPoint[] = Array.from({ length: hours + 1 }, (_, i) => ({
      t: monthStart + i * HOUR,
      v: 500 + i * 0.5,
    }));
    // The meter itself shows other numbers: it was replaced at some point.
    const recent = [
      { t: at('2026-07-28T11:50:00+02:00'), v: 40 },
      { t: at('2026-07-28T12:10:00+02:00'), v: 40.2 },
      { t: at('2026-07-28T12:20:00+02:00'), v: 40.3 },
    ];
    const points = continueTotals(totals, recent);
    expect(computeEnergyKwh(points, 'month', now)).toBeCloseTo(hours * 0.5 + 0.3);

    const daily = energyDailySeries(points, 'month', now);
    expect(daily).toHaveLength(28);
    expect(daily[0].v).toBeCloseTo(12);
    expect(daily[26].v).toBeCloseTo(12);
    expect(daily[27].v).toBeCloseTo(6.3);
  });

  it('ignores a meter reset in the running hour', () => {
    const recent = [
      { t: 10, v: 40 },
      { t: 30, v: 0 },
      { t: 40, v: 0.5 },
    ];
    expect(continueTotals([{ t: 20, v: 100 }], recent)).toEqual([
      { t: 20, v: 100 },
      { t: 30, v: 100 },
      { t: 40, v: 100.5 },
    ]);
  });
});
