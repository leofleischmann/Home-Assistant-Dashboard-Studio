import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  BRIGHTNESS, CLIMATE_PRESET, COLOR_TEMP, HVAC_MODE, NUMBER_VALUE, OPEN, PLAYING, POSITION, POWER, SPEED, TARGET,
  TARGET_HIGH, TARGET_LOW, VOLUME, mainNumberField, snapToStep, supportsColor,
} from '../src/sdk/hass/sources/controlFields';
import { ERROR_MS, LOST_MS, REST_MS, SETTLE_MS, controlStore } from '../src/sdk/hass/stores/controlStore';
import { hassStore } from '../src/sdk/hass/stores/hassStore';
import type { AppHass, HassEntity } from '../src/sdk/hass/types';

type Call = { service: string; data: Record<string, unknown> | undefined; target: unknown };

let calls: Call[] = [];
let states: Record<string, HassEntity> = {};
/** What HA answers to the next service calls. */
let answer: () => Promise<unknown> = async () => undefined;

function push(): void {
  hassStore.setHass({
    states,
    callService: (domain: string, service: string, data?: Record<string, unknown>, target?: unknown) => {
      calls.push({ service: `${domain}.${service}`, data, target });
      return answer();
    },
  } as unknown as AppHass);
}

/** The entity reports something new. */
function report(entity_id: string, state: string, attributes: Record<string, unknown> = {}): HassEntity {
  const entity = { ...states[entity_id], entity_id, state, attributes: { ...states[entity_id]?.attributes, ...attributes } } as HassEntity;
  states = { ...states, [entity_id]: entity };
  push();
  return entity;
}

const LAMP = 'light.lamp';
const percent = (value: number) => ({ brightness: Math.round(value * 2.55) });
const shown = () => {
  const { wish } = controlStore.get<number>(LAMP, 'brightness');
  return wish ?? BRIGHTNESS.read(hassStore.getEntity(LAMP));
};
/** Let the answers to service calls arrive. */
const answers = () => vi.advanceTimersByTimeAsync(0);

beforeEach(() => {
  vi.useFakeTimers();
  calls = [];
  states = {};
  answer = async () => undefined;
  report(LAMP, 'on', { ...percent(40), supported_color_modes: ['color_temp'] });
});

afterEach(async () => {
  // Every wish must end by itself: nothing may stay on screen forever.
  await vi.advanceTimersByTimeAsync(LOST_MS + ERROR_MS);
  for (const id of ['brightness', 'power', 'colorTemp']) {
    expect(controlStore.get(LAMP, id)).toEqual({ active: false, pending: false });
  }
  vi.useRealTimers();
});

describe('dragging', () => {
  it('shows the finger at once and sends only when it rests or lifts', async () => {
    for (const value of [45, 50, 55, 60]) {
      controlStore.input(LAMP, BRIGHTNESS, value);
      await vi.advanceTimersByTimeAsync(50);
    }
    expect(shown()).toBe(60);
    expect(calls).toEqual([]);

    void controlStore.release(LAMP, BRIGHTNESS, 60);
    expect(calls).toEqual([{ service: 'light.turn_on', data: { brightness_pct: 60 }, target: { entity_id: LAMP } }]);
  });

  it('sends while the finger rests, and not again when it lifts there', async () => {
    controlStore.input(LAMP, BRIGHTNESS, 60);
    await vi.advanceTimersByTimeAsync(REST_MS);
    expect(calls).toHaveLength(1);
    expect(await controlStore.release(LAMP, BRIGHTNESS, 60)).toBe(true);
    expect(calls).toHaveLength(1);
  });

  it('ignores what the lamp reports while the finger is down', async () => {
    controlStore.input(LAMP, BRIGHTNESS, 80);
    report(LAMP, 'on', percent(55));
    expect(shown()).toBe(80);
    void controlStore.release(LAMP, BRIGHTNESS, 80);
  });

  it('forgets the drag when the control leaves the screen under the finger', async () => {
    const tile = controlStore.subscribe(LAMP, 'brightness', () => {});
    const dock = controlStore.subscribe(LAMP, 'brightness', () => {});
    controlStore.input(LAMP, BRIGHTNESS, 80);
    dock();
    expect(shown()).toBe(80);
    tile();
    await vi.advanceTimersByTimeAsync(REST_MS);
    expect(shown()).toBe(40);
    expect(calls).toEqual([]);
  });

  it('does not jump back while the lamp fades through other values', async () => {
    controlStore.input(LAMP, BRIGHTNESS, 80);
    void controlStore.release(LAMP, BRIGHTNESS, 80);
    await answers();
    expect(shown()).toBe(80);
    report(LAMP, 'on', percent(55));
    expect(shown()).toBe(80);
    report(LAMP, 'on', percent(79));
    // Close enough after rounding: from here on the lamp speaks for itself.
    expect(shown()).toBe(79);
    expect(controlStore.get(LAMP, 'brightness').pending).toBe(false);
  });

  it('sends nothing when the finger was only scrolling', async () => {
    controlStore.input(LAMP, BRIGHTNESS, 90);
    controlStore.cancel(LAMP, BRIGHTNESS);
    await vi.advanceTimersByTimeAsync(REST_MS * 2);
    expect(shown()).toBe(40);
    expect(calls).toEqual([]);
  });

  it('sends nothing when dragged back to where it was, but does send a single step', async () => {
    controlStore.input(LAMP, BRIGHTNESS, 70);
    void controlStore.release(LAMP, BRIGHTNESS, 40);
    expect(calls).toEqual([]);

    controlStore.input(LAMP, BRIGHTNESS, 41);
    void controlStore.release(LAMP, BRIGHTNESS, 41);
    expect(calls).toHaveLength(1);
    await answers();
    expect(shown()).toBe(41);
  });
});

describe('when Home Assistant does not play along', () => {
  it('goes back and says why when the call fails, without rejecting', async () => {
    answer = () => Promise.reject({ code: 'home_assistant_error', message: 'Lampe antwortet nicht' });
    expect(await controlStore.commit(LAMP, BRIGHTNESS, 90)).toBe(false);
    expect(shown()).toBe(40);
    expect(controlStore.get(LAMP, 'brightness').error).toBe('Lampe antwortet nicht');
    await vi.advanceTimersByTimeAsync(ERROR_MS);
    expect(controlStore.get(LAMP, 'brightness').error).toBeUndefined();
  });

  it('tries again on release after a failure during the drag', async () => {
    answer = () => Promise.reject(new Error('busy'));
    controlStore.input(LAMP, BRIGHTNESS, 60);
    await vi.advanceTimersByTimeAsync(REST_MS);
    expect(shown()).toBe(60);
    answer = async () => undefined;
    await controlStore.release(LAMP, BRIGHTNESS, 60);
    expect(calls).toHaveLength(2);
  });

  it('believes the lamp when it ignores the command', async () => {
    void controlStore.commit(LAMP, BRIGHTNESS, 90);
    await answers();
    await vi.advanceTimersByTimeAsync(SETTLE_MS - 1);
    expect(shown()).toBe(90);
    await vi.advanceTimersByTimeAsync(1);
    expect(shown()).toBe(40);
  });

  it('gives up when the answer never comes', async () => {
    answer = () => new Promise(() => {});
    void controlStore.commit(LAMP, BRIGHTNESS, 90);
    await vi.advanceTimersByTimeAsync(LOST_MS);
    expect(shown()).toBe(40);
  });

  it('does not even try an unreachable or unknown device', async () => {
    report(LAMP, 'unavailable');
    controlStore.input(LAMP, BRIGHTNESS, 90);
    expect(await controlStore.commit(LAMP, BRIGHTNESS, 90)).toBe(false);
    expect(await controlStore.commit('light.missing', POWER, true)).toBe(false);
    expect(calls).toEqual([]);
  });

  it('drops the wish when the device disappears', () => {
    void controlStore.commit(LAMP, BRIGHTNESS, 90);
    report(LAMP, 'unavailable');
    expect(controlStore.get(LAMP, 'brightness').wish).toBeUndefined();
  });
});

describe('several commands', () => {
  it('only the answer to the latest one counts', async () => {
    let failFirst: (error: Error) => void = () => {};
    answer = () => new Promise((_, reject) => { failFirst = reject; });
    const first = controlStore.commit(LAMP, BRIGHTNESS, 20);
    answer = async () => undefined;
    void controlStore.commit(LAMP, BRIGHTNESS, 90);
    failFirst(new Error('too late'));
    expect(await first).toBe(false);
    expect(controlStore.get(LAMP, 'brightness')).toMatchObject({ wish: 90, error: undefined });
  });

  it('switching off makes an open brightness meaningless, and the other way round', () => {
    void controlStore.commit(LAMP, BRIGHTNESS, 90);
    void controlStore.commit(LAMP, POWER, false);
    expect(controlStore.get(LAMP, 'brightness').wish).toBeUndefined();
    void controlStore.commit(LAMP, BRIGHTNESS, 90);
    expect(controlStore.get(LAMP, 'power').wish).toBeUndefined();
  });

  it('shares one wish between two controls of the same lamp', () => {
    const tile = vi.fn();
    const dock = vi.fn();
    const stop = [tile, dock].map((listener) => controlStore.subscribe(LAMP, 'brightness', listener));
    controlStore.input(LAMP, BRIGHTNESS, 60);
    expect(tile).toHaveBeenCalled();
    expect(dock).toHaveBeenCalledTimes(tile.mock.calls.length);
    stop.forEach((unsubscribe) => unsubscribe());
  });
});

describe('covers', () => {
  const BLIND = 'cover.blind';
  beforeEach(() => report(BLIND, 'closed', { current_position: 0, supported_features: 15 }));
  const target = () => controlStore.get<number>(BLIND, 'position').wish;

  it('keeps showing the target until the cover arrives', async () => {
    void controlStore.commit(BLIND, POSITION, 60);
    await answers();
    report(BLIND, 'opening');
    await vi.advanceTimersByTimeAsync(20_000);
    expect(target()).toBe(60);
    report(BLIND, 'open', { current_position: 61 });
    expect(target()).toBeUndefined();
  });

  it('shows where it is when someone stops it on the way', async () => {
    void controlStore.commit(BLIND, POSITION, 60);
    await answers();
    report(BLIND, 'opening');
    report(BLIND, 'open', { current_position: 25 });
    await vi.advanceTimersByTimeAsync(SETTLE_MS);
    expect(target()).toBeUndefined();
  });

  it('can be opened before it ever reported a state', async () => {
    report(BLIND, 'unknown', { current_position: null });
    expect(await controlStore.commit(BLIND, OPEN, true)).toBe(true);
    expect(calls[0].service).toBe('cover.open_cover');
    report(BLIND, 'opening');
  });
});

describe('what devices can do', () => {
  const entity = (id: string, state: string, attributes: Record<string, unknown> = {}) => report(id, state, attributes);

  it('light', () => {
    const plain = entity('light.plain', 'on', { supported_color_modes: ['onoff'] });
    expect(BRIGHTNESS.supported(plain)).toBe(false);
    expect(BRIGHTNESS.read(plain)).toBe(100);
    const color = entity('light.color', 'on', { supported_color_modes: ['color_temp', 'xy'], color_temp: 370, max_color_temp_kelvin: 6536 });
    expect(COLOR_TEMP.read(color)).toBe(2703);
    expect(COLOR_TEMP.range(color)).toMatchObject({ min: 2000, max: 6536 });
    expect(supportsColor(color)).toBe(true);
    expect(supportsColor(plain)).toBe(false);
  });

  it('climate: the state is the mode, a range is sent complete', () => {
    const id = 'climate.room';
    const room = entity(id, 'heat_cool', { target_temp_low: 19, target_temp_high: 24, hvac_modes: ['off', 'heat_cool'], supported_features: 2 });
    expect(HVAC_MODE.read(room)).toBe('heat_cool');
    expect(TARGET.supported(room)).toBe(false);
    void controlStore.commit(id, TARGET_LOW, 20);
    void controlStore.commit(id, TARGET_HIGH, 25);
    // The second call must not undo the first, which HA has not reported yet.
    expect(calls.map(({ data }) => data)).toEqual([
      { target_temp_low: 20, target_temp_high: 24 },
      { target_temp_high: 25, target_temp_low: 20 },
    ]);
    expect(CLIMATE_PRESET.options(entity(id, 'heat', { preset_modes: ['eco'] }))).toEqual([]);
  });

  it('fan speed comes in the steps of the fan', () => {
    const fan = entity('fan.a', 'on', { percentage: 33, percentage_step: 100 / 3, supported_features: 1 });
    expect(snapToStep(40, SPEED.range(fan))).toBeCloseTo(33.33, 1);
    expect(SPEED.read(entity('fan.a', 'off'))).toBe(0);
  });

  it('a stream that cannot pause is stopped', () => {
    entity('media_player.radio', 'playing', { supported_features: 4 });
    void controlStore.commit('media_player.radio', PLAYING, false);
    entity('media_player.tv', 'playing', { supported_features: 1 });
    void controlStore.commit('media_player.tv', PLAYING, false);
    expect(calls.map(({ service }) => service)).toEqual(['media_player.media_stop', 'media_player.media_pause']);
  });

  it('an idle player is on', () => {
    expect(POWER.read(entity('media_player.tv', 'idle'))).toBe(true);
    expect(POWER.read(entity('media_player.tv', 'standby'))).toBe(false);
  });

  it('number.* is set through its own service, not the one of input_number', () => {
    entity('number.charge', '16', { min: 6, max: 32, step: 1 });
    void controlStore.commit('number.charge', NUMBER_VALUE, 20);
    expect(calls[0]).toMatchObject({ service: 'number.set_value', data: { value: 20 } });
  });

  it('finds the main number of an entity', () => {
    expect(mainNumberField(LAMP)).toBe(BRIGHTNESS);
    expect(mainNumberField('media_player.tv')).toBe(VOLUME);
    expect(mainNumberField('input_number.x')).toBe(NUMBER_VALUE);
  });
});

describe('snapToStep', () => {
  it('counts from the minimum, reaches both ends and leaves no rounding dust', () => {
    expect(snapToStep(2_231, { min: 2_202, max: 6_535, step: 50 })).toBe(2_252);
    expect(snapToStep(6_534, { min: 2_202, max: 6_535, step: 50 })).toBe(6_535);
    expect(snapToStep(9_999, { min: 2_202, max: 6_535, step: 50 })).toBe(6_535);
    expect(snapToStep(20.34, { min: 5, max: 30, step: 0.1 })).toBe(20.3);
    expect(snapToStep(5, { min: 0, max: 0, step: 1 })).toBe(0);
  });
});
