import { useCallback, useMemo, useSyncExternalStore } from 'react';
import { entityDisplayName, num, stateLabel } from '../../format';
import type { KnownEntityId } from '../entityId';
import { haptic } from '../frontend';
import {
  BRIGHTNESS, CLIMATE_FAN, CLIMATE_PRESET, COLOR, COLOR_TEMP, FAN_PRESET, FEATURE, HVAC_MODE, MUTE, OPEN, OSCILLATE,
  PLAYING, POSITION, POWER, SELECT_VALUE, SOURCE, SPEED, TARGET, TARGET_HIGH, TARGET_LOW, TILT, VOLUME,
  call, hasFeature, isPoweredOn, mainNumberField, supportsColor, type NumberField, type NumberRange, type SelectField,
} from '../sources/controlFields';
import { kelvinToRgb, lightColor, type Rgb } from '../sources/lightColor';
import { hassStore } from '../stores/hassStore';
import { controlStore, isControllable, type ControlField, type ControlState, type ControlValue } from '../stores/controlStore';
import type { HassEntity } from '../types';
import { useEntity } from './entity';

export type { Rgb };

// Operating devices. Each hook returns what a device shows and everything it
// can do; taps and drags show at once, HA confirms in the background.
// Commands resolve to `false` when HA refuses. They never reject, so they can
// go straight into `onClick`.

/** What every control has in common. */
interface ControlBase {
  /** Name of the setting, e.g. "Helligkeit". */
  label: string;
  /** `false`: this device cannot do it. `<Slider>` then renders nothing. */
  supported: boolean;
  /** Cannot be operated right now, e.g. because the device is unreachable. */
  disabled: boolean;
  /** Sent, but not confirmed by the device yet. */
  pending: boolean;
  /** Why the last command failed; disappears after a few seconds. */
  error?: string;
}

/** A number to drag. Made for `<Slider {...control} />`. */
export interface NumberControl extends ControlBase {
  /** What to show: the user's value while operating, otherwise the device's. */
  value: number;
  /** What the device itself reports. */
  actual?: number;
  min: number;
  max: number;
  step: number;
  unit: string;
  /** `value` with its unit, e.g. "40 %". */
  text: string;
  /** A finger is on the control. */
  active: boolean;
  /** CSS background explaining the values (colour temperature). */
  track?: string;
  /** Set a value right away. */
  set: (value: number) => Promise<boolean>;
  /** While dragging. */
  onInput: (value: number) => void;
  /** When the finger lifts. */
  onChange: (value: number) => void;
  /** The drag turned into something else, e.g. scrolling. */
  onCancel: () => void;
}

export interface SelectControl extends ControlBase {
  value?: string;
  /** Readable name of `value`. */
  text: string;
  options: readonly { value: string; label: string }[];
  set: (value: string) => Promise<boolean>;
}

export interface ToggleControl extends ControlBase {
  on: boolean;
  toggle: () => Promise<boolean>;
  set: (on: boolean) => Promise<boolean>;
}

export interface ColorControl extends ControlBase {
  value?: Rgb;
  active: boolean;
  set: (value: Rgb) => Promise<boolean>;
  onInput: (value: Rgb) => void;
  onChange: (value: Rgb) => void;
  onCancel: () => void;
}

/** What every device has in common. */
export interface DeviceControl {
  entityId: string;
  entity: HassEntity | undefined;
  name: string;
  /** Reachable: it can be operated. */
  available: boolean;
}

export interface SwitchControl extends DeviceControl {
  on: boolean;
  pending: boolean;
  error?: string;
  /** For a tap: switches to the other state and gives a short buzz. */
  toggle: () => Promise<boolean>;
  turnOn: () => Promise<boolean>;
  turnOff: () => Promise<boolean>;
}

// ── Building blocks ─────────────────────────────────────────

/** @internal */
export function useControlState<T extends ControlValue>(entityId: string, field: ControlField<T>): ControlState<T> {
  const subscribe = useCallback(
    (listener: () => void) => controlStore.subscribe(entityId, field.id, listener),
    [entityId, field],
  );
  return useSyncExternalStore(subscribe, () => controlStore.get<T>(entityId, field.id));
}

/** As exact as the control is, and never less than one digit: 21,5 °C, 0,25 bar. */
function valueText(value: number, { step, unit }: NumberRange): string {
  if (unit === 'K') return `${Math.round(value)} K`; // 2700 K, not 2.700 K
  const digits = unit === '%' ? 0 : Math.min(3, Math.max(1, (String(step).split('.')[1] ?? '').length));
  return unit ? `${num(value, digits)} ${unit}` : num(value, digits);
}

const clamp = (value: number, min: number, max: number) => Math.min(max, Math.max(min, value));

/** @internal */
export function useNumberField(entityId: string, field: NumberField): NumberControl {
  const entity = useEntity(entityId);
  const state = useControlState(entityId, field);
  const actions = useMemo(
    () => ({
      set: (value: number) => {
        const { min, max } = field.range(hassStore.getEntity(entityId));
        return controlStore.commit(entityId, field, clamp(value, min, max));
      },
      onInput: (value: number) => controlStore.input(entityId, field, value),
      onChange: (value: number) => void controlStore.release(entityId, field, value),
      onCancel: () => controlStore.cancel(entityId, field),
    }),
    [entityId, field],
  );
  return useMemo(() => {
    const range = field.range(entity);
    const usable = isControllable(entity);
    const actual = usable ? field.read(entity) : undefined;
    const known = state.wish ?? actual;
    return {
      ...range,
      ...actions,
      label: field.label,
      value: known ?? field.fallback?.(entity) ?? range.min,
      actual,
      text: known === undefined ? '–' : valueText(known, range),
      supported: field.supported(entity),
      disabled: !usable,
      active: state.active,
      pending: state.pending,
      error: state.error,
      track: field.track?.(entity),
    };
  }, [actions, entity, field, state]);
}

/** @internal */
export function useSelectField(entityId: string, field: SelectField): SelectControl {
  const entity = useEntity(entityId);
  const state = useControlState(entityId, field);
  const set = useCallback((value: string) => controlStore.commit(entityId, field, value), [entityId, field]);
  return useMemo(() => {
    const nameOf = (option: string) => (field.labels ? stateLabel(option, field.labels) : option);
    const usable = isControllable(entity);
    const options = field.options(entity);
    const value = state.wish ?? (usable ? field.read(entity) : undefined);
    return {
      label: field.label,
      value,
      text: value === undefined ? '–' : nameOf(value),
      options: options.map((option) => ({ value: option, label: nameOf(option) })),
      set,
      supported: options.length > 0,
      disabled: !usable,
      pending: state.pending,
      error: state.error,
    };
  }, [entity, field, set, state]);
}

/** @internal */
export function useToggleField(entityId: string, field: ControlField<boolean>, label: string, supported: boolean): ToggleControl {
  const entity = useEntity(entityId);
  const state = useControlState(entityId, field);
  const on = state.wish ?? field.read(entity) ?? false;
  const set = useCallback((next: boolean) => controlStore.commit(entityId, field, next), [entityId, field]);
  const toggle = useCallback(() => {
    haptic();
    return set(!on);
  }, [on, set]);
  return useMemo(
    () => ({ label, supported, disabled: !isControllable(entity), pending: state.pending, error: state.error, on, toggle, set }),
    [entity, label, on, set, state, supported, toggle],
  );
}

/** On/off plus the basics of a device. `on` may be implied by another wish. */
function usePower(entityId: string, implied?: boolean): SwitchControl {
  const entity = useEntity(entityId);
  const state = useControlState(entityId, POWER);
  const on = state.wish ?? implied ?? isPoweredOn(entity);
  const turnOn = useCallback(() => controlStore.commit(entityId, POWER, true), [entityId]);
  const turnOff = useCallback(() => controlStore.commit(entityId, POWER, false), [entityId]);
  const toggle = useCallback(() => {
    haptic();
    return on ? turnOff() : turnOn();
  }, [on, turnOff, turnOn]);
  return useMemo(
    () => ({
      entityId,
      entity,
      name: entityDisplayName(entity, entityId),
      available: isControllable(entity),
      on,
      pending: state.pending,
      error: state.error,
      toggle,
      turnOn,
      turnOff,
    }),
    [entity, entityId, on, state, toggle, turnOff, turnOn],
  );
}

// ── Devices ─────────────────────────────────────────────────

/** Anything that is on or off: switch, input_boolean, siren, group, … */
export function useSwitch(entityId: KnownEntityId): SwitchControl {
  return usePower(entityId);
}

export interface LightControl extends SwitchControl {
  brightness: NumberControl;
  colorTemp: NumberControl;
  color: ColorControl;
  /** How bright it is, 0 to 100. A lamp that cannot be dimmed is 0 or 100. */
  level: number;
  /** Colour of its light as shown right now; `undefined` while it is off. */
  rgb?: Rgb;
  /** Several things in one call, e.g. for a scene. `transition` in seconds. */
  set: (values: { brightness?: number; colorTemp?: number; color?: Rgb; transition?: number }) => Promise<boolean>;
}

/** A lamp: on/off, brightness, colour temperature, colour. */
export function useLight(entityId: KnownEntityId): LightControl {
  const entity = useEntity(entityId);
  const brightness = useNumberField(entityId, BRIGHTNESS);
  const kelvin = useNumberField(entityId, COLOR_TEMP);
  const colorState = useControlState(entityId, COLOR);
  const kelvinWish = useControlState(entityId, COLOR_TEMP).wish;
  const brightnessWish = useControlState(entityId, BRIGHTNESS).wish;
  // Pulling up the brightness of a lamp that is off switches it on.
  const power = usePower(entityId, brightnessWish === undefined ? undefined : brightnessWish > 0);
  const { on, available } = power;

  const actions = useMemo(
    () => ({
      color: {
        set: (rgb: Rgb) => controlStore.commit(entityId, COLOR, rgb),
        onInput: (rgb: Rgb) => controlStore.input(entityId, COLOR, rgb),
        onChange: (rgb: Rgb) => void controlStore.release(entityId, COLOR, rgb),
        onCancel: () => controlStore.cancel(entityId, COLOR),
      },
      set: (values: { brightness?: number; colorTemp?: number; color?: Rgb; transition?: number }) => {
        const lamp = hassStore.getEntity(entityId);
        const data: Record<string, unknown> = {};
        const wishes: [ControlField, ControlValue][] = [];
        const want = <T extends ControlValue>(field: ControlField<T>, value: T) =>
          wishes.push([field as unknown as ControlField, value]);
        // What this lamp cannot do is left out, so one scene fits all lamps.
        if (values.brightness === undefined || !BRIGHTNESS.supported(lamp)) want(POWER, true);
        else {
          data.brightness_pct = clamp(Math.round(values.brightness), 1, 100);
          want(BRIGHTNESS, data.brightness_pct as number);
        }
        if (values.color && supportsColor(lamp)) {
          data.rgb_color = [...values.color];
          want(COLOR, values.color);
        } else if (values.colorTemp !== undefined && COLOR_TEMP.supported(lamp)) {
          data.color_temp_kelvin = values.colorTemp;
          want(COLOR_TEMP, values.colorTemp);
        }
        if (values.transition !== undefined) data.transition = values.transition;
        return controlStore.commitAll(entityId, wishes, () => call(entityId, 'turn_on', data));
      },
    }),
    [entityId],
  );

  return useMemo(() => {
    const shown = colorState.wish ?? (kelvinWish === undefined ? lightColor(entity) : kelvinToRgb(kelvinWish));
    return {
      ...power,
      pending: power.pending || brightness.pending || kelvin.pending || colorState.pending,
      error: power.error ?? brightness.error ?? kelvin.error ?? colorState.error,
      brightness,
      // Changing the colour would switch the lamp on. Nobody expects that.
      colorTemp: { ...kelvin, disabled: kelvin.disabled || !on },
      color: {
        ...actions.color,
        label: 'Farbe',
        value: colorState.wish ?? COLOR.read(entity),
        supported: supportsColor(entity),
        disabled: !available || !on,
        active: colorState.active,
        pending: colorState.pending,
        error: colorState.error,
      },
      level: !on ? 0 : brightness.supported ? brightness.value : 100,
      rgb: on ? shown : undefined,
      set: actions.set,
    };
  }, [actions, available, brightness, colorState, entity, kelvin, kelvinWish, on, power]);
}

export interface CoverControl extends DeviceControl {
  isOpen: boolean;
  moving?: 'opening' | 'closing';
  /** 0 is closed, 100 is open. Shows the target while the cover moves. */
  position: NumberControl;
  tilt: NumberControl;
  pending: boolean;
  error?: string;
  open: () => Promise<boolean>;
  close: () => Promise<boolean>;
  stop: () => Promise<boolean>;
}

/** A blind, shutter, awning or garage door. */
export function useCover(entityId: KnownEntityId): CoverControl {
  const entity = useEntity(entityId);
  const position = useNumberField(entityId, POSITION);
  const tilt = useNumberField(entityId, TILT);
  const door = useControlState(entityId, OPEN);

  const actions = useMemo(() => {
    const drive = (open: boolean) => {
      haptic();
      const wishes: [ControlField, ControlValue][] = [[OPEN as unknown as ControlField, open]];
      if (POSITION.supported(hassStore.getEntity(entityId))) {
        wishes.push([POSITION as unknown as ControlField, open ? 100 : 0]);
      }
      return controlStore.commitAll(entityId, wishes, () => OPEN.send(entityId, open));
    };
    return {
      open: () => drive(true),
      close: () => drive(false),
      stop: () => {
        haptic();
        controlStore.forget(entityId, [OPEN.id, POSITION.id, TILT.id]);
        return controlStore.commitAll(entityId, [], () => call(entityId, 'stop_cover'));
      },
    };
  }, [entityId]);

  return useMemo(() => {
    const state = entity?.state;
    const fromPosition = position.pending || position.active ? position.value > 0 : undefined;
    return {
      entityId,
      entity,
      name: entityDisplayName(entity, entityId),
      available: isControllable(entity),
      isOpen: door.wish ?? fromPosition ?? OPEN.read(entity) ?? false,
      moving: state === 'opening' || state === 'closing' ? state : undefined,
      position,
      tilt,
      pending: door.pending || position.pending || tilt.pending,
      error: door.error ?? position.error ?? tilt.error,
      ...actions,
    };
  }, [actions, door, entity, entityId, position, tilt]);
}

export interface ClimateControl extends SwitchControl {
  /** Measured temperature and humidity, if the device has them. */
  current?: number;
  humidity?: number;
  /** What it is doing right now, e.g. "heating" or "idle". */
  action?: string;
  target: NumberControl;
  /** Only in heat/cool mode: the range to stay in. */
  targetLow: NumberControl;
  targetHigh: NumberControl;
  mode: SelectControl;
  preset: SelectControl;
  fanMode: SelectControl;
}

const optionalNumber = (value: unknown) => (typeof value === 'number' ? value : undefined);

/** A thermostat, heating or air conditioner. */
export function useClimate(entityId: KnownEntityId): ClimateControl {
  const mode = useSelectField(entityId, HVAC_MODE);
  const modeWish = useControlState(entityId, HVAC_MODE).wish;
  const power = usePower(entityId, modeWish === undefined ? undefined : modeWish !== 'off');
  const target = useNumberField(entityId, TARGET);
  const targetLow = useNumberField(entityId, TARGET_LOW);
  const targetHigh = useNumberField(entityId, TARGET_HIGH);
  const preset = useSelectField(entityId, CLIMATE_PRESET);
  const fanMode = useSelectField(entityId, CLIMATE_FAN);

  return useMemo(() => {
    const { current_temperature, current_humidity, hvac_action } = power.entity?.attributes ?? {};
    const parts = [power, target, targetLow, targetHigh, mode, preset, fanMode];
    return {
      ...power,
      pending: parts.some((part) => part.pending),
      error: parts.find((part) => part.error)?.error,
      current: optionalNumber(current_temperature),
      humidity: optionalNumber(current_humidity),
      action: typeof hvac_action === 'string' ? hvac_action : undefined,
      target,
      targetLow,
      targetHigh,
      mode,
      preset,
      fanMode,
    };
  }, [fanMode, mode, power, preset, target, targetHigh, targetLow]);
}

export interface FanControl extends SwitchControl {
  /** 0 to 100 %, in the steps the fan has. */
  speed: NumberControl;
  preset: SelectControl;
  oscillate: ToggleControl;
}

/** A fan or air purifier. */
export function useFan(entityId: KnownEntityId): FanControl {
  const speed = useNumberField(entityId, SPEED);
  const speedWish = useControlState(entityId, SPEED).wish;
  const power = usePower(entityId, speedWish === undefined ? undefined : speedWish > 0);
  const preset = useSelectField(entityId, FAN_PRESET);
  const oscillate = useToggleField(entityId, OSCILLATE, 'Schwenken', hasFeature(power.entity, FEATURE.fan.oscillate));
  return useMemo(
    () => ({
      ...power,
      pending: power.pending || speed.pending || preset.pending || oscillate.pending,
      error: power.error ?? speed.error ?? preset.error ?? oscillate.error,
      speed,
      preset,
      oscillate,
    }),
    [oscillate, power, preset, speed],
  );
}

export interface MediaPlayerControl extends SwitchControl {
  playing: boolean;
  title?: string;
  artist?: string;
  /** Cover image. */
  picture?: string;
  volume: NumberControl;
  mute: ToggleControl;
  source: SelectControl;
  hasNext: boolean;
  hasPrevious: boolean;
  playPause: () => Promise<boolean>;
  next: () => Promise<boolean>;
  previous: () => Promise<boolean>;
}

const optionalText = (value: unknown) => (typeof value === 'string' && value ? value : undefined);

/** A speaker, TV or receiver. */
export function useMediaPlayer(entityId: KnownEntityId): MediaPlayerControl {
  const power = usePower(entityId);
  const { entity } = power;
  const volume = useNumberField(entityId, VOLUME);
  const mute = useToggleField(entityId, MUTE, 'Stumm', hasFeature(entity, FEATURE.media.volumeMute));
  const source = useSelectField(entityId, SOURCE);
  const play = useToggleField(entityId, PLAYING, 'Wiedergabe', true);
  const skip = useMemo(() => {
    const send = (service: string) => () => {
      haptic();
      return controlStore.commitAll(entityId, [], () => call(entityId, service));
    };
    return { next: send('media_next_track'), previous: send('media_previous_track') };
  }, [entityId]);

  return useMemo(
    () => ({
      ...power,
      ...skip,
      pending: power.pending || play.pending || volume.pending || mute.pending || source.pending,
      error: power.error ?? play.error ?? volume.error ?? mute.error ?? source.error,
      playing: play.on,
      playPause: play.toggle,
      title: optionalText(entity?.attributes.media_title),
      artist: optionalText(entity?.attributes.media_artist),
      picture: optionalText(entity?.attributes.entity_picture),
      hasNext: hasFeature(entity, FEATURE.media.next),
      hasPrevious: hasFeature(entity, FEATURE.media.previous),
      volume,
      mute,
      source,
    }),
    [entity, mute, play, power, skip, source, volume],
  );
}

/**
 * The main number of an entity: the value of an input_number, but also the
 * brightness of a light, the volume of a player, the position of a cover.
 */
export function useNumber(entityId: KnownEntityId): NumberControl {
  return useNumberField(entityId, mainNumberField(entityId));
}

/** An input_select or select. */
export function useSelect(entityId: KnownEntityId): SelectControl {
  return useSelectField(entityId, SELECT_VALUE);
}
