import {
  haptic,
  openMoreInfo,
  useClimate,
  useCover,
  useEntitiesByDomain,
  useFan,
  useHold,
  useLight,
  useMediaPlayer,
  type SelectControl,
} from '@ha';
import { num } from '@ha/format';
import { ResponsiveGrid } from '@ha/layout';
import { Section, Slider } from '@ha/ui';
import { HookDemoCard } from './HookDemoCard';

/** Fertige Bedienung: Der Hook liefert Zustand, Regler und Befehle in einem. */
export function ControlsSection() {
  const lights = useEntitiesByDomain('light');
  const light = lights.find((l) => l.attributes.color_temp_kelvin !== undefined) ?? lights[0];
  const cover = useEntitiesByDomain('cover')[0];
  const climate = useEntitiesByDomain('climate')[0];
  const fan = useEntitiesByDomain('fan')[0];
  const player = useEntitiesByDomain('media_player')[0];

  return (
    <Section title="@ha — Geräte bedienen">
      <p className="rd-dd-lead">
        Ein Hook pro Gerät, <code>{'<Slider {...lampe.brightness} />'}</code> für jeden Regler.
        Er folgt sofort dem Finger, sendet sparsam, springt nicht zurück und fehlt von selbst,
        wenn das Gerät die Funktion nicht hat. Dazu gibt es <code>useSwitch</code>,{' '}
        <code>useNumber</code> und <code>useSelect</code>.
      </p>
      <ResponsiveGrid min={270}>
        {light && <LightDemo id={light.entity_id} />}
        {cover && <CoverDemo id={cover.entity_id} />}
        {climate && <ClimateDemo id={climate.entity_id} />}
        {fan && <FanDemo id={fan.entity_id} />}
        {player && <PlayerDemo id={player.entity_id} />}
      </ResponsiveGrid>
    </Section>
  );
}

function LightDemo({ id }: { id: string }) {
  const light = useLight(id);
  const hold = useHold({
    onTap: () => void light.toggle(),
    onHold: () => {
      haptic('medium');
      openMoreInfo(id);
    },
  });
  return (
    <HookDemoCard module="@ha" name="useLight(id)" hint={`${light.name} · lang drücken öffnet den HA-Dialog`}>
      <strong style={light.rgb && { color: `rgb(${light.rgb.join(' ')})` }}>
        {!light.available ? 'nicht erreichbar' : light.on ? `An, ${light.level} %` : 'Aus'}
      </strong>
      <Slider {...light.brightness} />
      <Slider {...light.colorTemp} />
      <div className="rd-dd-btn-row">
        <button type="button" className="rd-demo-btn" disabled={!light.available} {...hold.handlers}>
          {light.on ? 'Ausschalten' : 'Einschalten'}
        </button>
        <button
          type="button"
          className="rd-demo-btn"
          disabled={!light.available}
          onClick={() => void light.set({ brightness: 20, colorTemp: 2700, transition: 2 })}
        >
          Gemütlich
        </button>
      </div>
      {light.error && <small role="alert">{light.error}</small>}
    </HookDemoCard>
  );
}

function CoverDemo({ id }: { id: string }) {
  const cover = useCover(id);
  return (
    <HookDemoCard module="@ha" name="useCover(id)" hint={cover.name}>
      <strong>
        {cover.moving === 'opening' ? 'öffnet' : cover.moving === 'closing' ? 'schließt' : cover.isOpen ? 'offen' : 'geschlossen'}
      </strong>
      <Slider {...cover.position} />
      <div className="rd-dd-btn-row">
        <button type="button" className="rd-demo-btn" disabled={!cover.available} onClick={cover.open}>Auf</button>
        <button type="button" className="rd-demo-btn" disabled={!cover.available} onClick={cover.stop}>Stopp</button>
        <button type="button" className="rd-demo-btn" disabled={!cover.available} onClick={cover.close}>Zu</button>
      </div>
    </HookDemoCard>
  );
}

function ClimateDemo({ id }: { id: string }) {
  const climate = useClimate(id);
  return (
    <HookDemoCard module="@ha" name="useClimate(id)" hint={climate.name}>
      <strong>
        {num(climate.current)}° → {climate.target.text}
      </strong>
      <Slider {...climate.target} />
      <Choices control={climate.mode} />
    </HookDemoCard>
  );
}

function FanDemo({ id }: { id: string }) {
  const fan = useFan(id);
  return (
    <HookDemoCard module="@ha" name="useFan(id)" hint={fan.name}>
      <strong>{fan.on ? fan.speed.text : 'Aus'}</strong>
      <Slider {...fan.speed} />
      <div className="rd-dd-btn-row">
        <button type="button" className="rd-demo-btn" disabled={!fan.available} onClick={fan.toggle}>
          {fan.on ? 'Ausschalten' : 'Einschalten'}
        </button>
      </div>
    </HookDemoCard>
  );
}

function PlayerDemo({ id }: { id: string }) {
  const player = useMediaPlayer(id);
  return (
    <HookDemoCard module="@ha" name="useMediaPlayer(id)" hint={player.name}>
      <strong>{player.title ?? (player.playing ? 'spielt' : 'Pause')}</strong>
      <Slider {...player.volume} />
      <div className="rd-dd-btn-row">
        <button type="button" className="rd-demo-btn" disabled={!player.available} onClick={player.playPause}>
          {player.playing ? 'Pause' : 'Abspielen'}
        </button>
        {player.mute.supported && (
          <button type="button" className="rd-demo-btn" disabled={player.mute.disabled} onClick={player.mute.toggle}>
            {player.mute.on ? 'Ton an' : 'Stumm'}
          </button>
        )}
      </div>
      <Choices control={player.source} />
    </HookDemoCard>
  );
}

function Choices({ control }: { control: SelectControl }) {
  if (!control.supported) return null;
  return (
    <div className="rd-dd-btn-row" role="group" aria-label={control.label}>
      {control.options.map(({ value, label }) => (
        <button
          key={value}
          type="button"
          className={`rd-demo-btn ${value === control.value ? 'is-active' : ''}`}
          disabled={control.disabled}
          aria-pressed={value === control.value}
          onClick={() => void control.set(value)}
        >
          {label}
        </button>
      ))}
    </div>
  );
}
