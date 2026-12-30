/**
 * The flat as a 3D scene: WebGL without a library, and without React.
 *
 * The light from lib/light.ts becomes a picture on the floor. Walls and
 * furniture look up how bright it is right in front of them, so a wall only
 * lights up on the side where the lamp is.
 *
 * It only draws while something moves. Standing still costs nothing.
 */
import { DEVICES, ROOMS, type Room } from '../plan';
import { buildFlat, CENTER, createCamera, DISTANCE, STRIDE, type Camera, type Place, type View } from './geometry';
import { heatColor } from './heat';
import { COLS, expose, fields, ROWS, tint, toLinear, type Layer } from './light';
import type { Lamp, Sun } from './past';

export type FlatState = {
  lamps: Record<string, Lamp>;
  temperatures: Record<string, number | undefined>;
  /** Watts per sensor. */
  power: Record<string, number | undefined>;
  sun: Sun;
  /** 0…1: how much the clouds let through. */
  daylight: number;
};

export type SceneInput = {
  state: FlatState;
  /** While travelling in time the light follows the finger instead of fading. */
  quick: boolean;
  dark: boolean;
  /** Rooms coloured by temperature instead of lit. */
  heat: boolean;
  selected: string;
};

export const startView = (width: number, height: number): View => (width / height > 1.25 ? { yaw: -28, tilt: 48 } : { yaw: -42, tilt: 42 });
const TILT = [12, 74] as const;
const MAX_SPIN = 0.24;
const PADDING = 14;
const MAX_ZOOM = 6;

const VERTEX = `
attribute vec4 aPos; attribute vec2 aOut; attribute vec2 aUv; attribute vec3 aLook; attribute vec3 aTint;
uniform vec4 uTrig; uniform vec4 uFit; uniform vec2 uCenter;
varying vec2 vUv; varying vec2 vPlan; varying vec3 vLook; varying vec3 vTint; varying float vRise;
void main() {
  vec2 p = vec2(aPos.x - uCenter.x, uCenter.y - aPos.y);
  vec2 q = vec2(p.x * uTrig.x - p.y * uTrig.y, p.x * uTrig.y + p.y * uTrig.x);
  // Outer walls stand tall at the back and sink when turned to the front,
  // otherwise you would look at walls instead of rooms.
  float back = aOut.x * uTrig.y - aOut.y * uTrig.x;
  float wall = dot(aOut, aOut) > 0.0 ? mix(9.0, 92.0, smoothstep(-0.12, 0.5, back)) : 52.0;
  float z = aPos.z + aPos.w * wall;
  float near = z * uTrig.z - q.y * uTrig.w;
  float w = (${DISTANCE.toFixed(1)} - near) / ${DISTANCE.toFixed(1)};
  vec2 s = vec2(q.x, q.y * uTrig.z + z * uTrig.w);
  gl_Position = vec4(s * uFit.xy + uFit.zw * w, -near / 2400.0 * w, w);
  vUv = aUv; vPlan = aPos.xy; vLook = aLook; vTint = aTint; vRise = aPos.w;
}`;

const FRAGMENT = `
precision mediump float;
varying vec2 vUv; varying vec2 vPlan; varying vec3 vLook; varying vec3 vTint; varying float vRise;
uniform sampler2D uLight; uniform vec3 uScreens[${DEVICES.length}]; uniform vec3 uAmbient; uniform vec3 uCut; uniform vec3 uGlass; uniform vec3 uMark;
uniform vec4 uSelected; uniform float uOutline; uniform float uHeat;
void main() {
  vec4 light = texture2D(uLight, clamp(vUv, 0.0, 1.0));
  bool outside = vUv.x < 0.0 || vUv.y < 0.0 || vUv.x > 1.0 || vUv.y > 1.0;
  vec2 e = min(vPlan - uSelected.xy, uSelected.zw - vPlan);
  float d = min(e.x, e.y);
  // A little extra light in the selected room, so a dark one can be made out.
  vec3 ambient = mix(uAmbient, max(uAmbient, vec3(0.19)), step(0.0, d) * (1.0 - smoothstep(0.1, 0.26, max(light.r, max(light.g, light.b)))));
  vec3 own = mix(vTint, vec3(0.62 + 0.38 * dot(vTint, vec3(0.333))), uHeat);
  vec3 color = max(outside ? vec3(0.0) : light.rgb, ambient) * own * vLook.x * mix(1.0, 0.7, vRise);
  if (vLook.y > 2.5) {
    ${DEVICES.map((_, i) => `if (vLook.y > ${(2.5 + i).toFixed(1)}) color = uScreens[${i}];`).join(' ')}
  } else if (vLook.y > 1.5) color = uGlass;
  else if (vLook.y > 0.5) color = uCut;
  if (vLook.z > 0.5) {
    if (light.a < 0.5) discard;
    color = mix(color, uMark, uOutline * (0.06 * step(0.0, d) + 0.6 * smoothstep(13.0, 15.0, d) * smoothstep(20.0, 18.0, d)));
  }
  gl_FragColor = vec4(color, 1.0);
}`;

/** Percent to amount of light. Even 1 % should be visible. */
const amount = (pct: number) => (pct <= 0 ? 0 : 0.05 + 0.95 * (pct / 100) ** 1.5);
const clamp = (value: number, min: number, max: number) => Math.max(min, Math.min(max, value));
export const isRunning = (state: FlatState, device: (typeof DEVICES)[number]) => (state.power[device.power] ?? 0) > device.above;

export type FlatScene = NonNullable<ReturnType<typeof createScene>>;
/** The room the camera stands in, and how far it has flown there (0…1). */
export type Shot = { room?: string; close: number; width: number; height: number };

/**
 * `null` if the browser has no WebGL. `onDraw` puts the names onto the rooms
 * after every picture and returns `true` while one of them is still moving.
 */
export function createScene(canvas: HTMLCanvasElement, start: View, onDraw: (camera: Camera, roomAt: (x: number, y: number) => string | undefined, shot: Shot) => boolean) {
  const gl = canvas.getContext('webgl', { alpha: true, antialias: true, premultipliedAlpha: true });
  if (!gl) return null;

  const program = gl.createProgram()!;
  for (const [type, source] of [[gl.VERTEX_SHADER, VERTEX], [gl.FRAGMENT_SHADER, FRAGMENT]] as const) {
    const shader = gl.createShader(type)!;
    gl.shaderSource(shader, source);
    gl.compileShader(shader);
    gl.attachShader(program, shader);
  }
  gl.linkProgram(program);
  if (!gl.getProgramParameter(program, gl.LINK_STATUS)) {
    console.warn('[Loft] no 3D', gl.getProgramInfoLog(program));
    return null;
  }
  gl.useProgram(program);
  gl.enable(gl.DEPTH_TEST);
  const at = (name: string) => gl.getUniformLocation(program, name);
  const uniforms = {
    trig: at('uTrig'), fit: at('uFit'), center: at('uCenter'), screens: at('uScreens'), ambient: at('uAmbient'), cut: at('uCut'),
    glass: at('uGlass'), mark: at('uMark'), selected: at('uSelected'), outline: at('uOutline'), heat: at('uHeat'),
  };

  const data = buildFlat(DEVICES.map((device) => device.power));
  gl.bindBuffer(gl.ARRAY_BUFFER, gl.createBuffer());
  gl.bufferData(gl.ARRAY_BUFFER, data, gl.STATIC_DRAW);
  ([['aPos', 4, 0], ['aOut', 2, 4], ['aUv', 2, 6], ['aLook', 3, 8], ['aTint', 3, 11]] as const).forEach(([name, size, offset]) => {
    const location = gl.getAttribLocation(program, name);
    gl.enableVertexAttribArray(location);
    gl.vertexAttribPointer(location, size, gl.FLOAT, false, STRIDE * 4, offset * 4);
  });
  gl.bindTexture(gl.TEXTURE_2D, gl.createTexture());
  for (const [key, value] of [[gl.TEXTURE_MIN_FILTER, gl.LINEAR], [gl.TEXTURE_MAG_FILTER, gl.LINEAR], [gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE], [gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE]]) {
    gl.texParameteri(gl.TEXTURE_2D, key, value);
  }
  const image = new ImageData(COLS, ROWS);

  const calm = window.matchMedia('(prefers-reduced-motion: reduce)').matches;
  /** How far to go in `dt` when a movement takes about `ms`. */
  const ease = (dt: number, ms: number) => (calm ? 1 : 1 - Math.exp(-dt / ms));
  const view = { ...start };
  const spin = { yaw: 0, tilt: 0 };
  const lens = { zoom: 1, anchor: [...CENTER, 0] as [number, number, number] };
  const glow: Record<string, { level: number; rgb: number[] }> = {};
  /** Set while the view travels somewhere by itself. */
  let target: View | null = null;
  /** The room the camera flies to or stands in. */
  let aim: Room | null = null;
  /** After a pinch the picture stays where it is. */
  let free = false;
  /** The view before zooming in; that is where it returns to. */
  let before: View | null = null;
  let close = 0;
  let heat = 0;
  let input: SceneInput | null = null;
  let camera: Camera | null = null;
  let held = false;
  let repaint = true;
  let frame = 0;
  let last = 0;

  const size = () => [canvas.clientWidth, canvas.clientHeight] as const;
  const request = () => {
    if (frame) return;
    last = performance.now();
    frame = requestAnimationFrame(tick);
  };

  /** Computes the light one step further; `true` while something still fades. */
  function light({ state, quick, dark }: SceneInput, dt: number): boolean {
    const step = ease(dt, quick ? 60 : 170);
    // At most one new field per picture: on first open the rooms light up one
    // after the other instead of the page freezing for a moment.
    let budget = 1;
    let moving = false;
    const layers: Layer[] = [];
    const add = (key: string, make: () => Layer['field'], rgb: readonly number[], level: number) => {
      if (level <= 0.001) return;
      if (!fields.has(key) && budget-- <= 0) moving = true;
      else layers.push({ field: make(), rgb, level });
    };
    for (const { light: id, lamps } of ROOMS) {
      const lamp = state.lamps[id];
      const wanted = amount(lamp?.pct ?? 0);
      const tone = (lamp?.rgb ?? [255, 169, 87]).map(toLinear);
      const now = (glow[id] ??= { level: 0, rgb: tone });
      // A light that goes out keeps its colour.
      const rgb = wanted > 0 ? tone : now.rgb;
      now.level += (wanted - now.level) * step;
      now.rgb = now.rgb.map((c, i) => c + (rgb[i] - c) * step);
      if (Math.max(Math.abs(wanted - now.level), ...now.rgb.map((c, i) => Math.abs(c - rgb[i]))) > 0.002) moving = true;
      else Object.assign(now, { level: wanted, rgb });
      add(id, () => fields.lamps(id, lamps), now.rgb, now.level * 1.05);
    }
    for (const device of DEVICES) add(device.power, () => fields.lamps(device.power, [device.glow]), device.rgb, isRunning(state, device) ? device.strength : 0);
    // In coarse steps: that is how often the sun moves visibly.
    const grid = quick ? 6 : 2;
    const azimuth = Math.round(state.sun.azimuth / grid) * grid;
    const elevation = Math.round((state.sun.elevation / grid) * 2) * (grid / 2);
    const up = clamp((elevation + 6) / 18, 0, 1);
    add('sky', fields.sky, [0.74, 0.86, 1], up * (0.2 + 0.2 * state.daylight));
    if (elevation >= 2) add(`sun${azimuth}/${elevation}`, () => fields.sun(azimuth, elevation), elevation < 12 ? [1, 0.56, 0.24] : [1, 0.78, 0.5], up * state.daylight * 0.6);

    expose(image.data, layers, dark ? [0.0085, 0.009, 0.0115] : [1.15, 1.14, 1.11]);
    if (heat > 0) {
      const neutral = dark ? [74, 78, 88] : [196, 198, 204];
      tint(image.data, ROOMS.map((room) => {
        const value = state.temperatures[room.temperature];
        return { field: fields.room(room.name, room.rect), rgb: value === undefined ? neutral : heatColor(value).map((c) => (dark ? c * 0.86 : c)) };
      }), neutral, heat);
    }
    gl!.texImage2D(gl!.TEXTURE_2D, 0, gl!.RGBA, gl!.RGBA, gl!.UNSIGNED_BYTE, image);
    return moving;
  }

  /** Travels, turns or swings out; `true` while the view moves. */
  function move(dt: number): boolean {
    if (target) {
      const step = ease(dt, 190);
      const turn = ((((target.yaw - view.yaw) % 360) + 540) % 360) - 180;
      view.yaw += turn * step;
      view.tilt += (target.tilt - view.tilt) * step;
      if (Math.abs(turn) + Math.abs(target.tilt - view.tilt) > 0.05) return true;
      Object.assign(view, target);
      target = null;
      return false;
    }
    if (held || calm) return false;
    view.yaw += spin.yaw * dt;
    view.tilt = clamp(view.tilt + spin.tilt * dt, ...TILT);
    const drag = Math.exp(-dt / 260);
    spin.yaw *= drag;
    spin.tilt *= drag;
    return Math.abs(spin.yaw) + Math.abs(spin.tilt) > 0.004;
  }

  const middle = ({ rect: [x, y, w, d] }: Room): Place => [x + w / 2, y + d / 2, 35];

  /** Flies to the chosen room or back; `true` on the way. */
  function fly(dt: number): boolean {
    const step = ease(dt, 165);
    close += ((aim ? 1 : 0) - close) * step;
    let moving = Math.abs((aim ? 1 : 0) - close) > 0.004;
    if (!moving) close = aim ? 1 : 0;
    if (free) return moving;
    let goal = 1;
    if (aim) {
      const [x, y, w, d] = aim.rect;
      const corners = [0, 62].flatMap((z): Place[] => [[x, y, z], [x + w, y, z], [x + w, y + d, z], [x, y + d, z]]);
      goal = clamp(createCamera(view, ...size(), PADDING).zoomFor(corners, 26), 1, MAX_ZOOM);
      middle(aim).forEach((value, i) => {
        lens.anchor[i] += (value - lens.anchor[i]) * step;
        if (Math.abs(value - lens.anchor[i]) > 0.5) moving = true;
      });
    }
    lens.zoom *= (goal / lens.zoom) ** step;
    if (Math.abs(Math.log(goal / lens.zoom)) > 0.002) moving = true;
    else lens.zoom = goal;
    return moving;
  }

  function tick(now: number) {
    frame = 0;
    if (!input || canvas.clientWidth === 0) return;
    const dt = Math.min(50, Math.max(1, now - last));
    last = now;
    let again = move(dt);
    if (fly(dt)) again = true;
    const warm = input.heat ? 1 : 0;
    if (heat !== warm) {
      heat += (warm - heat) * ease(dt, 130);
      if (Math.abs(warm - heat) < 0.01) heat = warm;
      repaint = again = true;
    }
    if (repaint) repaint = light(input, dt);
    if (draw(input)) again = true;
    if (again || repaint) frame = requestAnimationFrame(tick);
  }

  function draw({ dark, selected, state }: SceneInput): boolean {
    const [width, height] = size();
    const ratio = Math.min(window.devicePixelRatio || 1, 2);
    const [w, h] = [Math.round(width * ratio), Math.round(height * ratio)];
    if (canvas.width !== w || canvas.height !== h) Object.assign(canvas, { width: w, height: h });
    camera = createCamera(view, width, height, PADDING, lens);
    gl!.viewport(0, 0, w, h);
    gl!.clearColor(0, 0, 0, 0);
    gl!.clear(gl!.COLOR_BUFFER_BIT | gl!.DEPTH_BUFFER_BIT);
    gl!.uniform4fv(uniforms.trig, camera.trig);
    gl!.uniform4fv(uniforms.fit, camera.fit);
    gl!.uniform2f(uniforms.center, ...CENTER);
    gl!.uniform3fv(uniforms.ambient, dark ? [0.088, 0.095, 0.108] : [0.7, 0.703, 0.71]);
    gl!.uniform3fv(uniforms.cut, dark ? [0.3, 0.307, 0.32] : [0.47, 0.477, 0.49]);
    gl!.uniform3fv(uniforms.glass, dark ? [0.52, 0.68, 0.92] : [0.36, 0.54, 0.86]);
    gl!.uniform3fv(uniforms.mark, dark ? [1, 1, 1] : [0.1, 0.1, 0.1]);
    gl!.uniform3fv(uniforms.screens, DEVICES.flatMap((device) => (isRunning(state, device) ? device.rgb.map((c) => 0.25 + c * 0.7) : [0.05, 0.055, 0.07])));
    gl!.uniform1f(uniforms.outline, 1 - close);
    gl!.uniform1f(uniforms.heat, heat);
    const [x, y, rw, rd] = ROOMS.find((room) => room.name === selected)?.rect ?? [0, 0, -1, -1];
    gl!.uniform4f(uniforms.selected, x, y, x + rw, y + rd);
    gl!.drawArrays(gl!.TRIANGLES, 0, data.length / STRIDE);
    return onDraw(camera, roomAt, { room: aim?.name, close, width, height });
  }

  /** The floor first, then higher: tapping a shelf means the room it stands in. */
  function roomAt(px: number, py: number): string | undefined {
    for (const z of [0, 40, 80]) {
      const [x, y] = camera?.unproject(px, py, z) ?? [-1, -1];
      const room = ROOMS.find(({ rect: [rx, ry, w, d] }) => x >= rx && x <= rx + w && y >= ry && y <= ry + d);
      if (room) return room.name;
    }
    return undefined;
  }

  return {
    roomAt,
    resize: request,
    update(next: SceneInput) {
      input = next;
      repaint = true;
      request();
    },
    grab() {
      held = true;
      target = null;
      spin.yaw = spin.tilt = 0;
    },
    /** The finger moved this many pixels in this many milliseconds. */
    turn(dx: number, dy: number, ms: number) {
      const [yaw, tilting] = [dx * 0.38, -dy * 0.22];
      view.yaw += yaw;
      view.tilt = clamp(view.tilt + tilting, ...TILT);
      const speed = (delta: number) => clamp(delta / Math.max(8, ms), -MAX_SPIN, MAX_SPIN);
      spin.yaw += (speed(yaw) - spin.yaw) * 0.4;
      spin.tilt += (speed(tilting) - spin.tilt) * 0.4;
      request();
    },
    /** Lets go; after a pause it does not swing on. */
    release(idle: number) {
      held = false;
      if (idle > 80) spin.yaw = spin.tilt = 0;
      request();
    },
    glideTo(next: View) {
      target = next;
      request();
    },
    /** Zoom to a room, or back to the whole flat with `null`. */
    focus(name: string | null) {
      const room = ROOMS.find((r) => r.name === name) ?? null;
      if (room && !aim && !free) before = { ...view };
      if (room && lens.zoom < 1.05) lens.anchor = [...middle(room)];
      if (!room) {
        if (before) target = before;
        before = null;
      }
      aim = room;
      free = false;
      request();
    },
    /** Two fingers: their middle before and after, and how much they spread. */
    pinch(from: Point2, to: Point2, factor: number) {
      if (!camera) return;
      if (!aim && !free) before = { ...view };
      target = null;
      free = true;
      const [px, py] = camera.unproject(...from, 35);
      lens.zoom = clamp(lens.zoom * factor, 1, MAX_ZOOM);
      lens.anchor = [...camera.hold([px, py, 35], ...to, lens.zoom), 35];
      // The camera stops at the edge; then the anchor must not run on.
      const [width, height] = size();
      camera = createCamera(view, width, height, PADDING, lens);
      lens.anchor = [...camera.unproject(width / 2, height / 2, 35), 35];
      request();
    },
    /** After letting go: `false` if that is practically the whole flat again. */
    settle(): boolean {
      if (lens.zoom >= 1.2) return true;
      this.focus(null);
      return false;
    },
    view: (): View => ({ yaw: Math.round(view.yaw % 360), tilt: Math.round(view.tilt) }),
    dispose() {
      cancelAnimationFrame(frame);
      frame = -1;
      gl.getExtension('WEBGL_lose_context')?.loseContext();
    },
  };
}

type Point2 = readonly [number, number];
