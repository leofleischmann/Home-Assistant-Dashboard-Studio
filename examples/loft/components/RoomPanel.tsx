import { useClimate, useCover, useEntityState, useLight, useMediaPlayer, type HistoryPoint } from '@ha';
import { Slider } from '@ha/ui';
import type { Room } from '../plan';

/** Everything the selected room can do. Each block is one hook and its props. */
export function RoomPanel({ room, history }: { room: Room; history: readonly HistoryPoint[] | undefined }) {
  const temperature = Number.parseFloat(useEntityState(room.temperature) ?? '');
  const humidity = Number.parseFloat(useEntityState(room.humidity) ?? '');
  return (
    <section className="lo-panel" aria-label={room.name}>
      <header className="lo-panel__head">
        <h2>{room.name}</h2>
        <p>{Number.isFinite(temperature) ? temperature.toFixed(1) : '–'}° {Number.isFinite(humidity) && <span>{Math.round(humidity)} %</span>}</p>
      </header>
      <Sparkline points={history} />
      <Light id={room.light} />
      {room.cover && <Blinds id={room.cover} />}
      {room.climate && <Heating id={room.climate} />}
      {room.player && <Player id={room.player} />}
    </section>
  );
}

function Light({ id }: { id: string }) {
  const light = useLight(id);
  return (
    <div className="lo-block" style={{ '--lo-glow': light.rgb?.join(' ') ?? '140 146 160' } as React.CSSProperties}>
      <button type="button" className={`lo-power${light.on ? ' is-on' : ''}`} disabled={!light.available} aria-pressed={light.on} aria-label="Light" onClick={light.toggle}>
        <Icon d="M9.5 18h5M10.2 21h3.6M12 3a6 6 0 0 0-3.7 10.7c.8.7 1.2 1.4 1.2 2.3h5c0-.9.4-1.6 1.2-2.3A6 6 0 0 0 12 3z" />
      </button>
      <div className="lo-block__sliders">
        <Slider {...light.brightness} color="rgb(var(--lo-glow))" />
        <Slider {...light.colorTemp} />
      </div>
    </div>
  );
}

function Blinds({ id }: { id: string }) {
  const { position, open, stop, close, moving } = useCover(id);
  return (
    <div className="lo-row">
      <span>Blinds<small>{moving ?? (position.value === 0 ? 'closed' : `${position.value} % open`)}</small></span>
      <Slider {...position} />
      <div className="lo-buttons">
        <button type="button" aria-label="Open" onClick={open}><Icon d="m7 14 5-5 5 5" /></button>
        <button type="button" aria-label="Stop" onClick={stop}><Icon d="M8.5 8.5h7v7h-7z" /></button>
        <button type="button" aria-label="Close" onClick={close}><Icon d="m7 10 5 5 5-5" /></button>
      </div>
    </div>
  );
}

function Heating({ id }: { id: string }) {
  const { target, action } = useClimate(id);
  return (
    <div className="lo-row">
      <span>Heating<small>{action === 'heating' ? 'warming up' : 'holding'}</small></span>
      <Slider {...target} />
      <output className="lo-target">{target.value.toFixed(1)}°</output>
    </div>
  );
}

function Player({ id }: { id: string }) {
  const player = useMediaPlayer(id);
  return (
    <div className="lo-row">
      <span>{player.title ?? 'Music'}<small>{player.artist ?? 'nothing playing'}</small></span>
      <Slider {...player.volume} />
      <div className="lo-buttons">
        <button type="button" aria-label={player.playing ? 'Pause' : 'Play'} onClick={player.playPause}><Icon d={player.playing ? 'M9 7v10M15 7v10' : 'm9 7 8 5-8 5z'} /></button>
        {player.hasNext && <button type="button" aria-label="Next" onClick={player.next}><Icon d="m7 7 8 5-8 5zM17 7v10" /></button>}
      </div>
    </div>
  );
}

function Sparkline({ points = [] }: { points?: readonly HistoryPoint[] }) {
  if (points.length < 2) return <div className="lo-spark" />;
  const values = points.map(({ v }) => v);
  const [low, high] = [Math.min(...values), Math.max(...values)];
  const [from, to] = [points[0].t, points[points.length - 1].t];
  const line = points.map(({ t, v }) => `${(((t - from) / (to - from)) * 300).toFixed(1)} ${(40 - ((v - low) / Math.max(0.5, high - low)) * 34).toFixed(1)}`).join('L');
  return (
    <div className="lo-spark">
      <svg viewBox="0 0 300 46" preserveAspectRatio="none" aria-hidden><path d={`M${line}`} /></svg>
      <small>24 h<span>{low.toFixed(1)}° – {high.toFixed(1)}°</span></small>
    </div>
  );
}

const Icon = ({ d }: { d: string }) => (
  <svg viewBox="0 0 24 24" width="20" height="20" aria-hidden><path d={d} fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" /></svg>
);
