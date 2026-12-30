import { useEffect, useMemo, useRef, useState, type KeyboardEvent, type PointerEvent } from 'react';
import { ROOMS } from '../plan';
import { HOURS, type Past, type Sun } from '../lib/past';

const SPAN = HOURS * 3_600_000;
/** One full run takes this long. */
const PLAY_MS = 18_000;
/** Closer than this to the right edge means "now". */
const SNAP = 0.985;

/**
 * Drag it, and the flat shows how it was. Every lamp has a lane in its own
 * colour; behind them lies the sky, bright by day and dark at night.
 */
export function Timeline({ past, now, moment, onMoment, sun }: {
  past: Past;
  now: number;
  /** `null` is the present. */
  moment: number | null;
  onMoment: (moment: number | null) => void;
  sun: (t: number) => Sun;
}) {
  const [playing, setPlaying] = useState(false);
  const from = now - SPAN;
  const share = moment === null ? 1 : Math.min(1, Math.max(0, (moment - from) / SPAN));
  const at = (t: number) => `${(((t - from) / SPAN) * 100).toFixed(2)}%`;
  const go = (next: number) => onMoment(next >= SNAP ? null : from + Math.max(0, next) * SPAN);

  const position = useRef(share);
  position.current = share;
  useEffect(() => {
    if (!playing) return;
    let next = position.current >= SNAP ? 0 : position.current;
    const timer = window.setInterval(() => {
      next += 66 / PLAY_MS;
      if (next >= 1) setPlaying(false);
      onMoment(next >= 1 ? null : Date.now() - (1 - next) * SPAN);
    }, 66);
    return () => window.clearInterval(timer);
  }, [playing, onMoment]);

  const sky = useMemo(() => `linear-gradient(90deg, ${Array.from({ length: 49 }, (_, i) => {
    const day = Math.max(0, Math.min(1, (sun(from + (SPAN * i) / 48).elevation + 6) / 16));
    return `rgb(150 185 230 / ${(day * 0.26).toFixed(3)})`;
  }).join(', ')})`, [sun, Math.floor(now / 600_000)]);
  const first = new Date(from).setMinutes(0, 0, 0);
  const hours = Array.from({ length: HOURS }, (_, i) => first + (i + 1) * 3_600_000).filter((t) => new Date(t).getHours() % 6 === 0);

  const seek = (event: PointerEvent<HTMLElement>) => {
    const { left, width } = event.currentTarget.getBoundingClientRect();
    setPlaying(false);
    go((event.clientX - left) / width);
  };
  const onKeyDown = (event: KeyboardEvent) => {
    const by = { ArrowLeft: -1, ArrowRight: 1, PageDown: -8, PageUp: 8, Home: -999, End: 999 }[event.key];
    if (!by) return;
    event.preventDefault();
    setPlaying(false);
    go(share + by / 144);
  };
  const clock = (t: number) => new Date(t).toLocaleTimeString('en-GB', { hour: '2-digit', minute: '2-digit' });

  return (
    <section className="lo-time" aria-label="Time travel">
      <header>
        <button type="button" className="lo-chip" onClick={() => setPlaying(!playing)}>{playing ? 'Pause' : 'Replay the day'}</button>
        <strong>{moment === null ? 'Now' : clock(moment)}</strong>
        {moment !== null && <button type="button" className="lo-chip" onClick={() => { setPlaying(false); onMoment(null); }}>Back to now</button>}
      </header>
      <div className="lo-time__track" role="slider" tabIndex={0} aria-label="Moment" aria-valuemin={0} aria-valuemax={100} aria-valuenow={Math.round(share * 100)}
        aria-valuetext={moment === null ? 'Now' : clock(moment)} onKeyDown={onKeyDown}
        onPointerDown={(event) => { event.currentTarget.setPointerCapture(event.pointerId); seek(event); }}
        onPointerMove={(event) => { if (event.currentTarget.hasPointerCapture(event.pointerId)) seek(event); }}>
        <div className="lo-time__lanes" style={{ backgroundImage: sky }}>
          {ROOMS.map(({ light, name }) => {
            const steps = past.lamps[light] ?? [];
            return (
              <span key={light} title={name}>
                {steps.map(({ t, v }, i) => v.pct > 0 && (
                  <i key={t} style={{ left: at(Math.max(from, t)), right: `calc(100% - ${at(steps[i + 1]?.t ?? now)})`, background: `rgb(${v.rgb.join(' ')})`, opacity: 0.35 + v.pct / 155 }} />
                ))}
              </span>
            );
          })}
        </div>
        <b style={{ left: `${share * 100}%` }} />
        {hours.map((t) => <small key={t} style={{ left: at(t) }}>{clock(t)}</small>)}
      </div>
    </section>
  );
}
