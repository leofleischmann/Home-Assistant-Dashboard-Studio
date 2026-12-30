import { useEffect, useRef, useState, type PointerEvent } from 'react';
import { haptic, usePersistentState } from '@ha';
import { DEVICES, ROOMS } from '../plan';
import type { View } from '../lib/geometry';
import { HEAT_RANGE, heatGradient } from '../lib/heat';
import { createScene, isRunning, startView, type FlatScene, type SceneInput } from '../lib/scene';

/** Where a name may stand, as a share of the room; the centre first. */
const SPOTS = [[0.5, 0.5], [0.5, 0.72], [0.72, 0.5], [0.28, 0.5], [0.5, 0.28], [0.74, 0.76], [0.26, 0.76], [0.26, 0.24]] as const;

/**
 * The flat to touch: one finger turns it, two fingers zoom, a tap flies to a
 * room. Nothing is switched here, that is what the room panel is for.
 */
export function House({ onSelect, onHeat, ...input }: SceneInput & { onSelect: (room: string) => void; onHeat: (heat: boolean) => void }) {
  const { state, selected, heat, dark, quick } = input;
  const root = useRef<HTMLDivElement>(null);
  const canvas = useRef<HTMLCanvasElement>(null);
  const labels = useRef(new Map<string, HTMLElement>());
  const scene = useRef<FlatScene | null>(null);
  const [angle, setAngle] = usePersistentState<View | null>('loft-angle', null);
  const [zoomed, setZoomed] = useState(false);
  const latest = useRef({ input, angle, zoomed });
  latest.current = { input, angle, zoomed };

  useEffect(() => {
    const element = canvas.current!;
    const start = latest.current.angle ?? startView(element.clientWidth, element.clientHeight);
    const places = new Map<string, [number, number]>();
    // A little swing at the beginning shows that the model can be turned.
    const built = createScene(element, { yaw: start.yaw + 26, tilt: start.tilt - 8 }, (camera, roomAt, shot) => {
      let moving = false;
      const taken: number[][] = [[shot.width - 60, shot.height - 20, 74, 24]];
      const put = (node: HTMLElement, x: number, y: number, visible: boolean) => {
        node.style.transform = `translate(${x.toFixed(1)}px, ${y.toFixed(1)}px) translate(-50%, -50%)`;
        node.classList.toggle('is-hidden', !visible);
      };
      const isFree = (x: number, y: number, hw: number, hh: number) =>
        x - hw > 0 && x + hw < shot.width && y - hh > 0 && y + hh < shot.height && taken.every(([tx, ty, tw, th]) => Math.abs(tx - x) > tw + hw || Math.abs(ty - y) > th + hh);
      for (const { name, rect: [x, y, w, d] } of ROOMS) {
        const node = labels.current.get(name);
        if (!node) continue;
        const [hw, hh] = [node.offsetWidth / 2 - 4, node.offsetHeight / 2 - 3];
        // A name stands where its room can be seen and no other name is. Inside
        // a room the panel already says where you are.
        const spot = name === shot.room ? undefined : SPOTS.map(([u, v]) => [x + w * u, y + d * v] as const).find((p) => {
          const [px, py] = camera.project(...p, 6);
          return isFree(px, py, hw, hh) && roomAt(px, py) === name;
        });
        const place: [number, number] = places.get(name) ?? [spot?.[0] ?? x + w / 2, spot?.[1] ?? y + d / 2];
        places.set(name, place);
        if (spot) {
          place[0] += (spot[0] - place[0]) * 0.18;
          place[1] += (spot[1] - place[1]) * 0.18;
          if (Math.hypot(spot[0] - place[0], spot[1] - place[1]) > 1) moving = true;
          taken.push([...camera.project(...spot, 6), hw, hh]);
        }
        const [px, py] = camera.project(...place, 6);
        put(node, px, py, Boolean(spot));
      }
      for (const { name, label } of DEVICES) {
        const node = labels.current.get(name);
        if (!node) continue;
        const [px, py] = camera.project(label[0], label[1], label[2]);
        put(node, px, py, isFree(px, py, node.offsetWidth / 2, 8));
      }
      return moving;
    });
    scene.current = built;
    if (!built) return;
    built.update(latest.current.input);
    built.glideTo(start);
    const observer = new ResizeObserver(() => built.resize());
    observer.observe(element);
    return () => {
      observer.disconnect();
      built.dispose();
      scene.current = null;
    };
  }, []);

  // Only what changes the picture; `state` is a new object on every render.
  const key = JSON.stringify([state.lamps, Math.round(state.sun.azimuth), Math.round(state.sun.elevation), state.daylight, DEVICES.map((d) => isRunning(state, d)), quick, dark, selected, heat && state.temperatures]);
  useEffect(() => scene.current?.update(latest.current.input), [key]);
  // Inside a room the camera follows the selection.
  useEffect(() => {
    if (latest.current.zoomed) scene.current?.focus(selected);
  }, [selected]);

  const enter = (name: string) => {
    haptic('selection');
    onSelect(name);
    scene.current?.focus(name);
    setZoomed(true);
  };
  const leave = () => {
    scene.current?.focus(null);
    setZoomed(false);
  };

  const fingers = useRef(new Map<number, { x: number; y: number }>());
  const pinching = useRef(false);
  const press = useRef<{ x: number; y: number; time: number; dragging: boolean } | null>(null);

  const down = (event: PointerEvent<HTMLElement>) => {
    if (event.button !== 0) return;
    fingers.current.set(event.pointerId, { x: event.clientX, y: event.clientY });
    scene.current?.grab();
    pinching.current ||= fingers.current.size > 1;
    press.current = pinching.current ? null : { x: event.clientX, y: event.clientY, time: event.timeStamp, dragging: false };
  };
  const move = (event: PointerEvent<HTMLElement>) => {
    const finger = fingers.current.get(event.pointerId);
    if (!finger) return;
    if (pinching.current) {
      const [a, b] = [...fingers.current.values()];
      if (!b) return;
      const { left, top } = root.current!.getBoundingClientRect();
      const spread = () => ({ middle: [(a.x + b.x) / 2 - left, (a.y + b.y) / 2 - top] as const, gap: Math.max(24, Math.hypot(a.x - b.x, a.y - b.y)) });
      const before = spread();
      Object.assign(finger, { x: event.clientX, y: event.clientY });
      const after = spread();
      scene.current?.pinch(before.middle, after.middle, after.gap / before.gap);
      return;
    }
    const p = press.current;
    if (!p) return;
    if (!p.dragging) {
      if (Math.hypot(event.clientX - p.x, event.clientY - p.y) < 7) return;
      p.dragging = true;
      event.currentTarget.setPointerCapture(event.pointerId);
    }
    scene.current?.turn(event.clientX - p.x, event.clientY - p.y, event.timeStamp - p.time);
    Object.assign(p, { x: event.clientX, y: event.clientY, time: event.timeStamp });
  };
  const up = (event: PointerEvent<HTMLElement>) => {
    if (!fingers.current.delete(event.pointerId)) return;
    if (pinching.current) {
      // Wait for both, or the second finger would turn the model while lifting.
      if (fingers.current.size > 0) return;
      pinching.current = false;
      scene.current?.release(Infinity);
      setZoomed(scene.current?.settle() ?? false);
      return;
    }
    const p = press.current;
    press.current = null;
    if (!p) return;
    scene.current?.release(event.timeStamp - p.time);
    if (event.type === 'pointercancel') return;
    if (p.dragging) {
      if (!zoomed) setAngle(scene.current?.view() ?? null);
    } else if (!(event.target as Element).closest('button')) {
      const { left, top } = event.currentTarget.getBoundingClientRect();
      const room = scene.current?.roomAt(event.clientX - left, event.clientY - top);
      if (room) enter(room);
      else if (zoomed) leave();
    }
  };

  const label = (name: string) => (node: HTMLElement | null) => {
    if (node) labels.current.set(name, node);
  };
  return (
    <div ref={root} className="lo-house" onPointerDown={down} onPointerMove={move} onPointerUp={up} onPointerCancel={up}>
      <canvas ref={canvas} aria-hidden />
      {ROOMS.map((room) => (
        <button key={room.name} ref={label(room.name)} type="button" aria-pressed={room.name === selected} onClick={() => enter(room.name)}
          className={`lo-house__room${(state.lamps[room.light]?.pct ?? 0) > 60 && !heat ? ' is-bright' : ''}`}>
          {room.name}<b>{state.temperatures[room.temperature]?.toFixed(1) ?? '–'}°</b>
        </button>
      ))}
      {!quick && DEVICES.map(({ name, power }) => (
        <span key={name} ref={label(name)} className="lo-house__watt">{name} {Math.round(state.power[power] ?? 0)} W</span>
      ))}
      {zoomed && <button type="button" className="lo-chip lo-house__back" onClick={leave}>‹ Whole flat</button>}
      <div className="lo-house__mode">
        {heat && <span className="lo-house__scale">{HEAT_RANGE[0]}°<i style={{ background: heatGradient }} />{HEAT_RANGE[1]}°</span>}
        <button type="button" className="lo-chip" aria-pressed={heat} onClick={() => onHeat(!heat)}>Temperature</button>
      </div>
    </div>
  );
}
