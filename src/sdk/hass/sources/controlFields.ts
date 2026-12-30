import { entityDomain, isEntityOn } from '../../entityActions';
import { hassStore } from '../stores/hassStore';
import { controlStore, type ControlField } from '../stores/controlStore';
import type { HassEntity } from '../types';
import { kelvinGradient, lightKelvin, lightRgb, type Rgb } from './lightColor';

// What can be operated on an entity, and how: which attribute holds the value,
// which service changes it, what the device supports. Read from the entity and
// never assumed, so a control stays correct when a device is replaced.

type Entity = HassEntity | undefined;

export interface NumberRange {
  min: number;
  max: number;
  step: number;
  unit: string;
}

export interface NumberField extends ControlField<number> {
  label: string;
  range(entity: Entity): NumberRange;
  supported(entity: Entity): boolean;
  /** Shown while the entity reports nothing (default: the minimum). */
  fallback?(entity: Entity): number;
  /** CSS background that shows what the values mean, e.g. warm to cold. */
  track?(entity: Entity): string;
}

export interface SelectField extends ControlField<string> {
  label: string;
  options(entity: Entity): readonly string[];
  /** Domain used to look up readable names for the options. */
  labels?: string;
}

const attr = (entity: Entity, name: string): unknown => entity?.attributes[name];

function numberAttr(entity: Entity, name: string): number | undefined {
  const value = attr(entity, name);
  return typeof value === 'number' && Number.isFinite(value) ? value : undefined;
}

function textAttr(entity: Entity, name: string): string | undefined {
  const value = attr(entity, name);
  return typeof value === 'string' ? value : undefined;
}

function listAttr(entity: Entity, name: string): readonly string[] {
  const value = attr(entity, name);
  return Array.isArray(value) ? value.filter((v): v is string => typeof v === 'string') : [];
}

/** Bits of `supported_features`, as defined by HA per domain. */
export const FEATURE = {
  climate: { target: 1, targetRange: 2, fanMode: 8, presetMode: 16, turnOff: 128, turnOn: 256 },
  cover: { setPosition: 4, stop: 8, setTilt: 128 },
  fan: { setSpeed: 1, oscillate: 2, presetMode: 8 },
  media: { pause: 1, volumeSet: 4, volumeMute: 8, previous: 16, next: 32, selectSource: 2048 },
} as const;

export function hasFeature(entity: Entity, bit: number): boolean {
  return ((numberAttr(entity, 'supported_features') ?? 0) & bit) !== 0;
}

export function call(entityId: string, service: string, data?: Record<string, unknown>, domain = entityDomain(entityId)): Promise<unknown> {
  return hassStore.callService(domain, service, data, { entity_id: entityId });
}

const PERCENT: NumberRange = { min: 0, max: 100, step: 1, unit: '%' };

// ── On / off ────────────────────────────────────────────────

/** A player that is idle is on, it just has nothing to play. */
export function isPoweredOn(entity: Entity): boolean {
  if (entity?.entity_id.startsWith('media_player.')) {
    return !['off', 'standby', 'unavailable', 'unknown'].includes(entity.state);
  }
  return isEntityOn(entity);
}

export const POWER: ControlField<boolean> = {
  id: 'power',
  read: (entity) => (entity ? isPoweredOn(entity) : undefined),
  // `homeassistant.turn_on` also covers groups, which have no service of their own.
  send: (id, on) => call(id, on ? 'turn_on' : 'turn_off', undefined, 'homeassistant'),
  clears: ['brightness', 'colorTemp', 'color', 'speed', 'mode'],
};

// ── Light ───────────────────────────────────────────────────

const colorModes = (entity: Entity) => listAttr(entity, 'supported_color_modes');

export const BRIGHTNESS: NumberField = {
  id: 'brightness',
  label: 'Helligkeit',
  range: () => ({ ...PERCENT, min: 1 }),
  supported: (entity) => colorModes(entity).some((mode) => mode !== 'onoff' && mode !== 'unknown'),
  read: (entity) => {
    if (!entity) return undefined;
    if (entity.state !== 'on') return 0;
    const raw = numberAttr(entity, 'brightness');
    return raw === undefined ? 100 : Math.max(1, Math.round((raw / 255) * 100));
  },
  send: (id, value) => call(id, 'turn_on', { brightness_pct: Math.round(value) }),
  tolerance: () => 1,
  clears: ['power'],
};

export const COLOR_TEMP: NumberField = {
  id: 'colorTemp',
  label: 'Farbtemperatur',
  range: (entity) => ({
    min: numberAttr(entity, 'min_color_temp_kelvin') ?? 2_000,
    max: numberAttr(entity, 'max_color_temp_kelvin') ?? 6_500,
    step: 50,
    unit: 'K',
  }),
  supported: (entity) => colorModes(entity).includes('color_temp'),
  read: lightKelvin,
  send: (id, value) => call(id, 'turn_on', { color_temp_kelvin: Math.round(value) }),
  // Lamps count in mired, which gets coarse towards cold white.
  tolerance: (entity) => Math.max(50, (lightKelvin(entity) ?? 0) * 0.02),
  fallback: (entity) => {
    const { min, max } = COLOR_TEMP.range(entity);
    return Math.round((min + max) / 2);
  },
  track: (entity) => {
    const { min, max } = COLOR_TEMP.range(entity);
    return kelvinGradient(min, max);
  },
  clears: ['color'],
};

export const supportsColor = (entity: Entity): boolean =>
  colorModes(entity).some((mode) => ['hs', 'xy', 'rgb', 'rgbw', 'rgbww'].includes(mode));

export const COLOR: ControlField<Rgb> = {
  id: 'color',
  read: lightRgb,
  send: (id, rgb) => call(id, 'turn_on', { rgb_color: [...rgb] }),
  tolerance: () => 10,
  clears: ['colorTemp'],
};

// ── Cover ───────────────────────────────────────────────────

const isMoving = (entity: Entity) => entity?.state === 'opening' || entity?.state === 'closing';

export const POSITION: NumberField = {
  id: 'position',
  label: 'Position',
  range: () => PERCENT,
  supported: (entity) => hasFeature(entity, FEATURE.cover.setPosition),
  read: (entity) => numberAttr(entity, 'current_position'),
  send: (id, value) => call(id, 'set_cover_position', { position: Math.round(value) }),
  tolerance: () => 2,
  busy: isMoving,
  clears: ['open'],
};

export const TILT: NumberField = {
  ...POSITION,
  id: 'tilt',
  label: 'Neigung',
  supported: (entity) => hasFeature(entity, FEATURE.cover.setTilt),
  read: (entity) => numberAttr(entity, 'current_tilt_position'),
  send: (id, value) => call(id, 'set_cover_tilt_position', { tilt_position: Math.round(value) }),
  clears: undefined,
};

export const OPEN: ControlField<boolean> = {
  id: 'open',
  read: (entity) => {
    if (entity?.state === 'open' || entity?.state === 'opening') return true;
    return entity?.state === 'closed' || entity?.state === 'closing' ? false : undefined;
  },
  send: (id, open) => call(id, open ? 'open_cover' : 'close_cover'),
  clears: ['position'],
};

// ── Climate ─────────────────────────────────────────────────

function targetRange(entity: Entity): NumberRange {
  const units = (hassStore.getHass()?.config as { unit_system?: { temperature?: string } } | undefined)?.unit_system;
  const unit = units?.temperature ?? '°C';
  return {
    min: numberAttr(entity, 'min_temp') ?? 7,
    max: numberAttr(entity, 'max_temp') ?? 35,
    step: numberAttr(entity, 'target_temp_step') ?? (unit === '°F' ? 1 : 0.5),
    unit,
  };
}

const halfStep = (entity: Entity) => targetRange(entity).step / 2;

export const TARGET: NumberField = {
  id: 'target',
  label: 'Zieltemperatur',
  range: targetRange,
  supported: (entity) => hasFeature(entity, FEATURE.climate.target),
  read: (entity) => numberAttr(entity, 'temperature'),
  send: (id, value) => call(id, 'set_temperature', { temperature: value }),
  tolerance: halfStep,
};

/** One end of a heat/cool range. HA wants both ends in every call. */
const rangeEnd = (id: string, label: string, own: string, otherId: string, other: string): NumberField => ({
  id,
  label,
  range: targetRange,
  supported: (entity) => hasFeature(entity, FEATURE.climate.targetRange),
  read: (entity) => numberAttr(entity, own),
  send: (entityId, value) => {
    const otherEnd = controlStore.get<number>(entityId, otherId).wish ?? numberAttr(hassStore.getEntity(entityId), other);
    return call(entityId, 'set_temperature', { [own]: value, [other]: otherEnd });
  },
  tolerance: halfStep,
});

export const TARGET_LOW = rangeEnd('targetLow', 'Heizen ab', 'target_temp_low', 'targetHigh', 'target_temp_high');
export const TARGET_HIGH = rangeEnd('targetHigh', 'Kühlen ab', 'target_temp_high', 'targetLow', 'target_temp_low');

export const HVAC_MODE: SelectField = {
  id: 'mode',
  label: 'Betriebsart',
  labels: 'climate',
  options: (entity) => listAttr(entity, 'hvac_modes'),
  read: (entity) => (entity && entity.state !== 'unknown' ? entity.state : undefined),
  send: (id, mode) => call(id, 'set_hvac_mode', { hvac_mode: mode }),
  clears: ['power'],
};

function attributeSelect(id: string, label: string, value: string, list: string, service: string, bit: number, labels?: string): SelectField {
  return {
    id,
    label,
    labels,
    options: (entity) => (hasFeature(entity, bit) ? listAttr(entity, list) : []),
    read: (entity) => textAttr(entity, value),
    send: (entityId, option) => call(entityId, service, { [value]: option }),
  };
}

export const CLIMATE_PRESET = attributeSelect('preset', 'Voreinstellung', 'preset_mode', 'preset_modes', 'set_preset_mode', FEATURE.climate.presetMode, 'climate');
export const CLIMATE_FAN = attributeSelect('fanMode', 'Lüfter', 'fan_mode', 'fan_modes', 'set_fan_mode', FEATURE.climate.fanMode, 'climate');

// ── Fan ─────────────────────────────────────────────────────

export const SPEED: NumberField = {
  id: 'speed',
  label: 'Geschwindigkeit',
  range: (entity) => ({ ...PERCENT, step: numberAttr(entity, 'percentage_step') || 1 }),
  supported: (entity) => hasFeature(entity, FEATURE.fan.setSpeed),
  read: (entity) => (entity && entity.state !== 'on' ? 0 : numberAttr(entity, 'percentage')),
  send: (id, value) => call(id, 'set_percentage', { percentage: Math.round(value) }),
  tolerance: (entity) => SPEED.range(entity).step / 2 + 1,
  clears: ['power', 'preset'],
};

export const FAN_PRESET = attributeSelect('preset', 'Voreinstellung', 'preset_mode', 'preset_modes', 'set_preset_mode', FEATURE.fan.presetMode, 'fan');

export const OSCILLATE: ControlField<boolean> = {
  id: 'oscillate',
  read: (entity) => (typeof attr(entity, 'oscillating') === 'boolean' ? (attr(entity, 'oscillating') as boolean) : undefined),
  send: (id, on) => call(id, 'oscillate', { oscillating: on }),
};

// ── Media player ────────────────────────────────────────────

export const VOLUME: NumberField = {
  id: 'volume',
  label: 'Lautstärke',
  range: () => PERCENT,
  supported: (entity) => hasFeature(entity, FEATURE.media.volumeSet),
  read: (entity) => {
    const level = numberAttr(entity, 'volume_level');
    return level === undefined ? undefined : Math.round(level * 100);
  },
  send: (id, value) => call(id, 'volume_set', { volume_level: Math.round(value) / 100 }),
  tolerance: () => 1,
};

export const MUTE: ControlField<boolean> = {
  id: 'mute',
  read: (entity) => (typeof attr(entity, 'is_volume_muted') === 'boolean' ? (attr(entity, 'is_volume_muted') as boolean) : undefined),
  send: (id, muted) => call(id, 'volume_mute', { is_volume_muted: muted }),
};

export const PLAYING: ControlField<boolean> = {
  id: 'playing',
  read: (entity) => (entity ? entity.state === 'playing' || entity.state === 'buffering' : undefined),
  send: (id, play) => {
    if (play) return call(id, 'media_play');
    // A radio stream often cannot pause, only stop.
    return call(id, hasFeature(hassStore.getEntity(id), FEATURE.media.pause) ? 'media_pause' : 'media_stop');
  },
};

export const SOURCE = attributeSelect('source', 'Quelle', 'source', 'source_list', 'select_source', FEATURE.media.selectSource);

// ── Helpers: input_number / number, input_select / select ───

export const NUMBER_VALUE: NumberField = {
  id: 'value',
  label: 'Wert',
  range: (entity) => ({
    min: numberAttr(entity, 'min') ?? 0,
    max: numberAttr(entity, 'max') ?? 100,
    step: numberAttr(entity, 'step') || 1,
    unit: textAttr(entity, 'unit_of_measurement') ?? '',
  }),
  supported: (entity) => !entity || ['input_number', 'number'].includes(entityDomain(entity.entity_id)),
  read: (entity) => {
    const value = entity ? Number.parseFloat(entity.state) : Number.NaN;
    return Number.isFinite(value) ? value : undefined;
  },
  send: (id, value) => call(id, 'set_value', { value }),
  tolerance: (entity) => NUMBER_VALUE.range(entity).step / 2,
};

export const SELECT_VALUE: SelectField = {
  id: 'value',
  label: 'Auswahl',
  options: (entity) => listAttr(entity, 'options'),
  read: (entity) => (entity && entity.state !== 'unknown' ? entity.state : undefined),
  send: (id, option) => call(id, 'select_option', { option }),
};

const MAIN_NUMBER: Record<string, NumberField> = {
  light: BRIGHTNESS,
  cover: POSITION,
  climate: TARGET,
  fan: SPEED,
  media_player: VOLUME,
};

/** The number people mean when they say "set it to 40": brightness, volume, … */
export function mainNumberField(entityId: string): NumberField {
  return MAIN_NUMBER[entityDomain(entityId)] ?? NUMBER_VALUE;
}

/** Nearest value a control may take, counted in steps from its minimum. */
export function snapToStep(value: number, { min, max, step }: Pick<NumberRange, 'min' | 'max' | 'step'>): number {
  if (!(max > min) || value <= min) return min;
  if (value >= max) return max;
  const snapped = step > 0 ? min + Math.round((value - min) / step) * step : value;
  // 0.1 steps add up to 20.300000000000001.
  return Math.min(max, Number(snapped.toFixed(4)));
}
