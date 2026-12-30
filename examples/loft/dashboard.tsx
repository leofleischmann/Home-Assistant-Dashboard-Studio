import { useCallback, useMemo, useState } from 'react';
import { callService, getAppHass, useDarkMode, useEntitiesByDomain, useEntity, useEntityState, useLight, usePersistentState, useTime, type HassEntity } from '@ha';
import { House } from './components/House';
import { RoomPanel } from './components/RoomPanel';
import { Timeline } from './components/Timeline';
import { daylightOf, lampOf, sunAt, usePast, valueAt } from './lib/past';
import type { FlatState } from './lib/scene';
import { DEVICES, ROOMS } from './plan';
import { STYLES } from './styles';

const SCENES = [{ id: 'scene.movie_night', name: 'Movie night' }, { id: 'scene.dinner', name: 'Dinner' }, { id: 'scene.everything_off', name: 'All off' }];

const number = (state: string | undefined) => {
  const value = Number.parseFloat(state ?? '');
  return Number.isFinite(value) ? value : undefined;
};
const byId = (entities: readonly HassEntity[]) => new Map(entities.map((entity) => [entity.entity_id, entity]));

export default function Dashboard() {
  const dark = useDarkMode();
  const now = useTime(30_000).getTime();
  const lights = byId(useEntitiesByDomain('light'));
  const sensors = byId(useEntitiesByDomain('sensor'));
  const sky = useEntity('sun.sun');
  const weather = useEntity('weather.home');
  const load = number(useEntityState('sensor.house_power'));
  const solar = number(useEntityState('sensor.solar_power'));

  const [selected, setSelected] = usePersistentState('loft-room', ROOMS[0].name);
  const room = ROOMS.find(({ name }) => name === selected) ?? ROOMS[0];
  // The same hook as in the panel: while a finger drags there, the model already follows.
  const lamp = useLight(room.light);

  const past = usePast();
  const [moment, setMoment] = useState<number | null>(null);
  const [heat, setHeat] = useState(false);
  const { latitude = 0, longitude = 0 } = (getAppHass()?.config ?? {}) as { latitude?: number; longitude?: number };
  const sun = useCallback((t: number) => sunAt(t, latitude, longitude), [latitude, longitude]);

  const state: FlatState = {
    lamps: Object.fromEntries(ROOMS.map(({ light }) => {
      if (moment !== null) return [light, valueAt(past.lamps[light], moment) ?? lampOf(undefined)];
      return [light, light === room.light && lamp.rgb ? { pct: lamp.level, rgb: lamp.rgb } : light === room.light ? lampOf(undefined) : lampOf(lights.get(light))];
    })),
    temperatures: Object.fromEntries(ROOMS.map(({ temperature }) =>
      [temperature, moment === null ? number(sensors.get(temperature)?.state) : valueAt(past.temperatures[temperature]?.map(({ t, v }) => ({ t, v })), moment)])),
    power: Object.fromEntries(DEVICES.map(({ power }) => [power, moment === null ? number(sensors.get(power)?.state) : 0])),
    sun: moment === null && sky ? { azimuth: Number(sky.attributes.azimuth), elevation: Number(sky.attributes.elevation) } : sun(moment ?? now),
    daylight: daylightOf(weather?.state),
  };

  const on = ROOMS.filter(({ light }) => state.lamps[light].pct > 0).length;
  const panel = useMemo(() => <RoomPanel key={room.name} room={room} history={past.temperatures[room.temperature]} />, [room, past.temperatures]);

  return (
    <div className="rd-root lo-root">
      <style>{STYLES}</style>
      <div className="lo">
        <header className="lo-head">
          <h1>The Loft</h1>
          <p>{on === 0 ? 'All lights off' : `${on} ${on === 1 ? 'light' : 'lights'} on`}</p>
          <nav>{SCENES.map(({ id, name }) => <button key={id} type="button" className="lo-chip" onClick={() => void callService('scene', 'turn_on', { entity_id: id })}>{name}</button>)}</nav>
          <dl>
            <div><dt>Outside</dt><dd>{Number(weather?.attributes.temperature ?? 0).toFixed(0)}°</dd></div>
            <div><dt>Solar</dt><dd>{((solar ?? 0) / 1000).toFixed(1)} kW</dd></div>
            <div><dt>Using</dt><dd>{((load ?? 0) / 1000).toFixed(1)} kW</dd></div>
          </dl>
        </header>
        <House state={state} quick={moment !== null} dark={dark} heat={heat} selected={room.name} onSelect={setSelected} onHeat={setHeat} />
        {panel}
        <Timeline past={past} now={now} moment={moment} onMoment={setMoment} sun={sun} />
      </div>
    </div>
  );
}
