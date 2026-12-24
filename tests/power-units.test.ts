import { createElement, type ComponentType } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { HassEntity } from '../src/sdk/hass/types';

const entities: Record<string, HassEntity> = {};

// The real hooks subscribe to the live store, which needs a DOM renderer.
vi.mock('../src/sdk/hass/hooks', () => ({
  useDarkMode: () => false,
  useEnergy: () => ({ kwh: 1, loading: false, daily: [], points: [], period: 'today' }),
  useEntity: (id: string) => entities[id],
  useEntityActions: () => ({ isOn: false, isAvailable: true, toggle: () => {} }),
}));
vi.mock('../src/sdk/hass/theme', () => ({ useTheme: () => ({ primary: '#03a9f4' }) }));
vi.mock('../src/sdk/ui/charts', () => ({ SparkChart: () => null }));

import { power, toWatts } from '../src/sdk/format';
import { DeviceCard } from '../src/sdk/ui/cards/composite/DeviceCard';
import { EnergyDeviceCard } from '../src/sdk/ui/cards/composite/EnergyDeviceCard';
import { suggestOrbRange, ValueOrb3D } from '../src/sdk/ui/featured/ValueOrb3D';

function sensor(state: string, unit?: string): HassEntity {
  const entity = {
    entity_id: 'sensor.power',
    state,
    attributes: { device_class: 'power', unit_of_measurement: unit },
  } as unknown as HassEntity;
  entities['sensor.power'] = entity;
  return entity;
}

function render<P extends object>(component: ComponentType<P>, props: P): string {
  return renderToStaticMarkup(createElement(component, props));
}

afterEach(() => {
  for (const id of Object.keys(entities)) delete entities[id];
});

describe('power units', () => {
  it('converts every unit HA allows for power sensors', () => {
    expect(toWatts('2.4', 'kW')).toBeCloseTo(2400);
    expect(toWatts(2, 'MW')).toBeCloseTo(2_000_000);
    // Not a typo: HA has milliwatts, too.
    expect(toWatts(2, 'mW')).toBeCloseTo(0.002);
    expect(toWatts(1000, 'BTU/h')).toBeCloseTo(293.07, 2);
  });

  it('leaves watts and unknown units alone', () => {
    expect(toWatts('450', 'W')).toBe(450);
    expect(toWatts('450')).toBe(450);
    expect(toWatts('450', 'VA')).toBe(450);
    expect(toWatts('unavailable', 'kW')).toBeUndefined();
  });

  it('formats a reading in watts', () => {
    expect(power('2.4', 'kW')).toBe('2.400 W');
    expect(power('450')).toBe('450 W');
    expect(power('unavailable', 'kW')).toBe('–');
  });
});

describe('cards with a kW sensor', () => {
  const energyCard = { name: 'A', energyId: 'sensor.energy', powerId: 'sensor.power' };
  const deviceCard = {
    name: 'A',
    powerId: 'sensor.power',
    kwhId: 'sensor.energy',
    costId: 'sensor.cost',
    switchId: 'switch.a',
  };

  it('EnergyDeviceCard shows watts and fills the bar accordingly', () => {
    sensor('0.075', 'kW');
    const html = render(EnergyDeviceCard, energyCard);
    expect(html).toContain('75 W');
    expect(html).toContain('width:50%');
  });

  it('DeviceCard shows watts and fills the bar accordingly', () => {
    sensor('0.075', 'kW');
    const html = render(DeviceCard, deviceCard);
    expect(html).toContain('75<small> W</small>');
    expect(html).toContain('width:50%');
  });

  it('DeviceCard still shows a dash without a reading', () => {
    sensor('unavailable', 'kW');
    expect(render(DeviceCard, deviceCard)).toContain('–<small> W</small>');
  });

  it('ValueOrb3D shows watts, its range stays in the unit of the sensor', () => {
    sensor('2.4', 'kW');
    const html = render(ValueOrb3D, { entityId: 'sensor.power', max: 9.6 });
    expect(html).toContain('2.400 W');
    expect(html).toContain('--vorb-intensity:0.5');
  });

  it('suggests an orb range in the unit of the sensor', () => {
    expect(suggestOrbRange(sensor('2.4', 'kW'))).toEqual({ min: 0, max: 4.5 });
    expect(suggestOrbRange(sensor('450', 'W'))).toEqual({ min: 0, max: 4500 });
    expect(suggestOrbRange(sensor('450'))).toEqual({ min: 0, max: 4500 });
  });
});
