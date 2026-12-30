// A simulated Home Assistant with an invented home. Runs in the browser, talks
// to nobody. Lamps take a moment to answer, blinds need time to move: close
// enough to try dashboards on, and the source of the pictures in the README.

const query = new URLSearchParams(location.search);
const HOUR = 3_600_000;
const DAY = 24 * HOUR;
const LATITUDE = 52.1;
const LONGITUDE = 11.6;

// ?at=2026-10-14T18:40 freezes the start time, so pictures come out the same.
if (query.get('at')) {
  const Real = Date;
  const shift = new Real(query.get('at')).getTime() - Real.now();
  window.Date = class extends Real {
    constructor(...args) {
      if (args.length) super(...args);
      else super(Real.now() + shift);
    }
    static now() { return Real.now() + shift; }
  };
}

const now = Date.now();
const midnight = new Date(now).setHours(0, 0, 0, 0);
const iso = (t) => new Date(t).toISOString();
const wait = (ms) => new Promise((done) => setTimeout(done, ms));
/** The same "random" number for the same input, so nothing flickers on reload. */
const noise = (n) => { const x = Math.sin(n * 127.1) * 43758.5453; return x - Math.floor(x); };
const wave = (t, seed) => Math.sin(t / 7e6 + seed) * 0.6 + Math.sin(t / 2.3e6 + seed * 3) * 0.4;
const hourOf = (t) => { const d = new Date(t); return d.getHours() + d.getMinutes() / 60; };

const states = {};
function set(id, state, attributes = {}, hoursAgo = 1 + noise(id.length) * 5) {
  const changed = iso(Date.now() - hoursAgo * HOUR);
  states[id] = { entity_id: id, state: String(state), attributes, last_changed: changed, last_updated: changed, context: { id: '', parent_id: null, user_id: null } };
}

/* ── The sun ──────────────────────────────────────────────── */

function sunAt(t) {
  const rad = Math.PI / 180;
  const days = t / DAY - 10_957.5;
  const g = (357.528 + 0.9856003 * days) * rad;
  const l = (280.46 + 0.9856474 * days + 1.915 * Math.sin(g) + 0.02 * Math.sin(2 * g)) * rad;
  const e = 23.439 * rad;
  const dec = Math.asin(Math.sin(e) * Math.sin(l));
  const h = (280.46062 + 360.98564737 * days + LONGITUDE) * rad - Math.atan2(Math.cos(e) * Math.sin(l), Math.cos(l));
  const lat = LATITUDE * rad;
  return {
    elevation: Math.asin(Math.sin(lat) * Math.sin(dec) + Math.cos(lat) * Math.cos(dec) * Math.cos(h)) / rad,
    azimuth: (Math.atan2(-Math.sin(h), Math.tan(dec) * Math.cos(lat) - Math.sin(lat) * Math.cos(h)) / rad + 360) % 360,
  };
}
function nextCrossing(up) {
  for (let t = Date.now(); ; t += 60_000) if (sunAt(t).elevation > 0 === up && sunAt(t - 60_000).elevation > 0 !== up) return iso(t);
}

/* ── Rooms ────────────────────────────────────────────────── */

const AREAS = { living_room: 'Living room', kitchen: 'Kitchen', bathroom: 'Bathroom', bedroom: 'Bedroom', office: 'Office' };
const CLIMATE = { living_room: [21.7, 46], kitchen: [22.6, 51], bathroom: [23.9, 63], bedroom: [18.9, 52], office: [21.1, 44] };
const areaOf = (id) => Object.keys(AREAS).find((area) => id.includes(area)) ?? null;

const color = (name, on, pct, kelvin, extra = {}) => ({
  friendly_name: name, supported_color_modes: ['color_temp', 'xy'], color_mode: on ? 'color_temp' : null, min_color_temp_kelvin: 2000, max_color_temp_kelvin: 6535,
  brightness: on ? Math.round(pct * 2.55) : null, color_temp_kelvin: on ? kelvin : null, supported_features: 44, ...extra,
});
/** From, to (hours), brightness, kelvin: how a normal day goes. */
const LAMP_DAY = {
  'light.living_room': [[6.9, 7.8, 60, 3400], [16.9, 19.6, 82, 3000], [19.6, 22.7, 38, 2400], [22.7, 23.3, 9, 2100]],
  'light.kitchen': [[6.7, 7.6, 100, 4200], [12.1, 12.7, 90, 4300], [17.6, 19.7, 100, 3300], [21.1, 21.3, 40, 2700]],
  'light.bathroom': [[6.4, 6.9, 75, 3600], [18.9, 19.4, 90, 3800], [22.6, 23, 30, 2300]],
  'light.bedroom': [[6.2, 6.7, 30, 2400], [22.3, 23.6, 22, 2200]],
  'light.office': [[8.1, 9.6, 90, 4600], [13, 16.1, 70, 4800], [17.1, 19.5, 85, 4100]],
};
const lampAt = (id, t) => LAMP_DAY[id].find(([from, to]) => hourOf(t) >= from && hourOf(t) < to);

const between = (t, from, to) => hourOf(t) >= from && hourOf(t) < to;
/** What a sensor reads at any time; the present is just the last point. */
const SERIES = {
  'sensor.outdoor_temperature': (t) => 9.6 + 4.4 * Math.sin(((hourOf(t) - 9.5) / 24) * 2 * Math.PI) + 0.5 * wave(t, 2),
  'sensor.solar_power': (t) => Math.max(0, Math.sin(Math.max(0, sunAt(t).elevation) * (Math.PI / 180))) * 7_400 * (0.82 + 0.18 * wave(t * 6, 4)),
  'sensor.tv_power': (t) => (between(t, 19.6, 22.7) ? 92 + 14 * wave(t * 9, 1) : 0.6),
  'sensor.desk_power': (t) => (between(t, 8, 12.1) || between(t, 13, 18.9) ? 118 + 26 * wave(t * 5, 2) : 2.4),
  'sensor.washing_machine_power': (t) => (between(t, 9.2, 10.9) ? 420 + 380 * Math.abs(wave(t * 40, 3)) : 1.1),
  'sensor.fridge_power': (t) => (Math.sin(t / 5.2e5) > 0.1 ? 74 : 3),
};
for (const [area, [temperature, humidity]] of Object.entries(CLIMATE)) {
  const seed = area.length;
  SERIES[`sensor.${area}_temperature`] = (t) => temperature + (area === 'bedroom' ? 1.5 : 0.9) * Math.sin(((hourOf(t) - 13) / 24) * 2 * Math.PI) + 0.35 * wave(t, seed);
  SERIES[`sensor.${area}_humidity`] = (t) => humidity + 4 * wave(t, seed + 1) + (area === 'bathroom' && (between(t, 6.5, 7.6) || between(t, 18.4, 19.5)) ? 17 : 0);
}
SERIES['sensor.house_power'] = (t) => 210 + ['tv', 'desk', 'washing_machine', 'fridge'].reduce((sum, id) => sum + SERIES[`sensor.${id}_power`](t), 0)
  + (between(t, 17.7, 18.6) ? 1_650 : 0) + (between(t, 6.9, 7.2) ? 1_100 : 0) + 45 * wave(t * 8, 7);

/** kWh of a day up to `t`, counted from midnight in quarter hours. */
const COUNTERS = { 'sensor.house_energy': 'sensor.house_power', 'sensor.solar_energy': 'sensor.solar_power' };
function kwhSince(power, from, to) {
  let sum = 0;
  for (let t = from; t < to; t += HOUR / 4) sum += SERIES[power](t) * Math.min(1 / 4, (to - t) / HOUR);
  return sum / 1000;
}

const measure = (id, name, unit, device_class) => set(id, SERIES[id](now).toFixed(unit === 'W' || unit === '%' ? 0 : 1), { friendly_name: name, unit_of_measurement: unit, device_class, state_class: 'measurement' }, 0.03);
for (const [area, name] of Object.entries(AREAS)) {
  const id = `light.${area}`;
  const lamp = lampAt(id, now);
  set(id, lamp ? 'on' : 'off', color(`${name} light`, Boolean(lamp), lamp?.[2], lamp?.[3]), 0.7);
  measure(`sensor.${area}_temperature`, `${name} temperature`, '°C', 'temperature');
  measure(`sensor.${area}_humidity`, `${name} humidity`, '%', 'humidity');
  set(`sensor.${area}_battery`, { living_room: 88, kitchen: 71, bathroom: 14, bedroom: 100, office: 46 }[area], { friendly_name: `${name} sensor battery`, unit_of_measurement: '%', device_class: 'battery' });
}
measure('sensor.outdoor_temperature', 'Outdoor temperature', '°C', 'temperature');
measure('sensor.house_power', 'House consumption', 'W', 'power');
measure('sensor.solar_power', 'Solar power', 'W', 'power');
for (const [id, name] of [['tv', 'TV'], ['desk', 'Desk'], ['washing_machine', 'Washing machine'], ['fridge', 'Fridge']]) measure(`sensor.${id}_power`, name, 'W', 'power');
for (const [id, power] of Object.entries(COUNTERS)) {
  set(id, (4_180 + kwhSince(power, midnight, now)).toFixed(2), { friendly_name: id.includes('solar') ? 'Solar energy' : 'House energy', unit_of_measurement: 'kWh', device_class: 'energy', state_class: 'total_increasing' }, 0.03);
}

/* ── Everything else ──────────────────────────────────────── */

set('sun.sun', sunAt(now).elevation > 0 ? 'above_horizon' : 'below_horizon', { friendly_name: 'Sun', ...sunAt(now), next_rising: nextCrossing(true), next_setting: nextCrossing(false), rising: hourOf(now) < 13 });
set('weather.home', sunAt(now).elevation > 0 ? 'partlycloudy' : 'clear-night', { friendly_name: 'Home', temperature: +SERIES['sensor.outdoor_temperature'](now).toFixed(1), temperature_unit: '°C', humidity: 68, wind_speed: 11, wind_bearing: 230, pressure: 1018, supported_features: 3 });
const cover = (id, name, position) => set(id, position ? 'open' : 'closed', { friendly_name: name, current_position: position, device_class: 'blind', supported_features: 15 });
cover('cover.living_room', 'Living room blinds', 80);
cover('cover.bedroom', 'Bedroom blinds', 0);
cover('cover.office', 'Office blinds', 55);
const heating = (id, name, target, action) => set(id, 'heat', { friendly_name: name, hvac_modes: ['off', 'heat', 'auto'], hvac_action: action, temperature: target, current_temperature: +SERIES[`sensor.${id.slice(8)}_temperature`](now).toFixed(1), min_temp: 15, max_temp: 26, target_temp_step: 0.5, preset_modes: ['none', 'eco', 'boost'], preset_mode: 'none', supported_features: 401 });
heating('climate.living_room', 'Living room heating', 22, 'heating');
heating('climate.bedroom', 'Bedroom heating', 18.5, 'idle');
set('fan.bedroom', 'on', { friendly_name: 'Bedroom fan', percentage: 33, percentage_step: 100 / 3, oscillating: true, supported_features: 51 });
set('media_player.living_room', 'playing', { friendly_name: 'Living room speaker', media_title: 'Harbour', media_artist: 'Demo Quartet', volume_level: 0.34, is_volume_muted: false, source_list: ['Radio', 'TV', 'Turntable'], source: 'Radio', supported_features: 1 + 4 + 8 + 16 + 32 + 128 + 256 + 2048 + 16384 });
set('switch.coffee_machine', 'off', { friendly_name: 'Coffee machine' });
set('switch.garden_lights', 'on', { friendly_name: 'Garden lights' });
set('input_boolean.guest_mode', 'off', { friendly_name: 'Guest mode' });
set('input_number.quiet_volume', 25, { friendly_name: 'Quiet volume', min: 0, max: 100, step: 5, unit_of_measurement: '%' });
set('input_select.house_mode', 'Home', { friendly_name: 'House mode', options: ['Home', 'Away', 'Night', 'Holiday'] });
set('lock.front_door', 'locked', { friendly_name: 'Front door' });
set('binary_sensor.front_door', 'off', { friendly_name: 'Front door', device_class: 'door' }, 2.2);
set('binary_sensor.hall_motion', 'on', { friendly_name: 'Hall motion', device_class: 'motion' }, 0.05);
set('binary_sensor.kitchen_window', 'off', { friendly_name: 'Kitchen window', device_class: 'window' }, 7);
set('vacuum.robot', 'docked', { friendly_name: 'Robot vacuum', battery_level: 96, supported_features: 13116 });
set('alarm_control_panel.home', 'disarmed', { friendly_name: 'Alarm', code_arm_required: false, supported_features: 3 });
set('person.alex', 'home', { friendly_name: 'Alex' }, 3.4);
set('person.kim', 'not_home', { friendly_name: 'Kim' }, 1.6);
set('calendar.household', 'off', { friendly_name: 'Household' });
set('timer.pasta', 'idle', { friendly_name: 'Pasta', duration: '0:09:00' });
set('update.demo_firmware', 'on', { friendly_name: 'Thermostat firmware', installed_version: '1.4.0', latest_version: '1.5.2' });
set('script.good_night', 'off', { friendly_name: 'Good night' });
set('automation.sunset_lights', 'on', { friendly_name: 'Lights at sunset' });
const SCENES = {
  'scene.movie_night': ['Movie night', { 'light.living_room': [12, 2100], 'light.kitchen': 0, 'light.bathroom': 0, 'light.bedroom': 0, 'light.office': 0, 'cover.living_room': 0 }],
  'scene.dinner': ['Dinner', { 'light.living_room': [55, 2500], 'light.kitchen': [90, 3000], 'light.office': 0 }],
  'scene.everything_off': ['Everything off', Object.fromEntries(Object.keys(LAMP_DAY).map((id) => [id, 0]))],
};
for (const [id, [name]] of Object.entries(SCENES)) set(id, 'unknown', { friendly_name: name });

/* ── Services ─────────────────────────────────────────────── */

let element;
const publish = () => { element.hass = makeHass(); };
function change(id, state, attributes = {}) {
  const old = states[id];
  if (!old) return;
  const next = String(state ?? old.state);
  states[id] = { ...old, state: next, attributes: { ...old.attributes, ...attributes }, last_updated: iso(Date.now()), last_changed: next === old.state ? old.last_changed : iso(Date.now()) };
  publish();
}

/** Lamps fade and report values on the way, like real ones. */
async function lamp(id, on, data) {
  const { brightness, color_temp_kelvin } = states[id].attributes;
  if (!on) return change(id, 'off', { brightness: null, color_temp_kelvin: null, rgb_color: null, color_mode: null });
  const from = brightness ?? 0;
  const to = data.brightness_pct ? Math.round(data.brightness_pct * 2.55) : data.brightness ?? (from || 160);
  const tone = data.rgb_color ? { rgb_color: data.rgb_color, color_temp_kelvin: null, color_mode: 'xy' } : { color_temp_kelvin: data.color_temp_kelvin ?? color_temp_kelvin ?? 2700, rgb_color: null, color_mode: 'color_temp' };
  for (const part of [0.5, 1]) {
    change(id, 'on', { brightness: Math.max(3, Math.round(from + (to - from) * part)), ...tone });
    await wait(130);
  }
}

const drives = {};
async function drive(id, to) {
  const run = (drives[id] = Symbol());
  let at = states[id].attributes.current_position;
  if (to === undefined || to === at) return change(id, at ? 'open' : 'closed');
  change(id, to > at ? 'opening' : 'closing');
  while (at !== to) {
    await wait(260);
    if (drives[id] !== run) return;
    at += Math.sign(to - at) * Math.min(6, Math.abs(to - at));
    change(id, at === to ? (to ? 'open' : 'closed') : undefined, { current_position: at });
  }
}

async function callService(domain, service, data = {}, target = {}) {
  const ids = [data.entity_id ?? target.entity_id ?? []].flat();
  await wait(90);
  for (const id of ids) {
    if (!states[id]) continue;
    const kind = id.split('.')[0];
    const on = service === 'toggle' ? !['on', 'open', 'playing', 'heat', 'unlocked'].includes(states[id].state) : !/off|close|stop|unlock/.test(service);
    if (kind === 'scene') {
      // The TV joins in; from then on it keeps its value.
      SERIES['sensor.tv_power'] = () => (id === 'scene.movie_night' ? 96 : 0.6);
      change('sensor.tv_power', SERIES['sensor.tv_power']().toFixed(0));
      for (const [entity, value] of Object.entries(SCENES[id][1])) {
        if (entity.startsWith('cover.')) void drive(entity, value);
        else void lamp(entity, Boolean(value), { brightness_pct: value[0], color_temp_kelvin: value[1] });
      }
    } else if (kind === 'light') void lamp(id, on, data);
    else if (kind === 'cover') void drive(id, service === 'stop_cover' ? undefined : data.position ?? (on ? 100 : 0));
    else if (kind === 'climate') change(id, data.hvac_mode ?? (service.startsWith('turn') ? (on ? 'heat' : 'off') : undefined), data.temperature ? { temperature: data.temperature, hvac_action: data.temperature > states[id].attributes.current_temperature ? 'heating' : 'idle' } : data.preset_mode ? { preset_mode: data.preset_mode } : {});
    else if (kind === 'fan') change(id, (data.percentage ?? (on ? 33 : 0)) > 0 ? 'on' : 'off', service === 'oscillate' ? { oscillating: data.oscillating } : { percentage: data.percentage ?? (on ? 33 : 0) });
    else if (kind === 'media_player') change(id, { media_pause: 'paused', media_play: 'playing', media_play_pause: states[id].state === 'playing' ? 'paused' : 'playing', turn_off: 'off', turn_on: 'idle' }[service], service === 'volume_set' ? { volume_level: data.volume_level } : service === 'volume_mute' ? { is_volume_muted: data.is_volume_muted } : service === 'select_source' ? { source: data.source } : {});
    else if (kind === 'lock') change(id, service === 'unlock' ? 'unlocked' : 'locked');
    else if (service === 'set_value') change(id, data.value);
    else if (service === 'select_option') change(id, data.option);
    else if (kind === 'vacuum') change(id, { start: 'cleaning', return_to_base: 'returning', pause: 'paused' }[service] ?? undefined);
    else if (['switch', 'input_boolean', 'automation', 'siren'].includes(kind)) change(id, on ? 'on' : 'off');
  }
}

/* ── History ──────────────────────────────────────────────── */

// Like the real recorder: of a lamp it keeps on and off, but neither brightness nor colour.
const row = (id, t, state) => ({ entity_id: id, state: String(state), attributes: { friendly_name: states[id].attributes.friendly_name }, last_changed: iso(t), last_updated: iso(t) });

function historyOf(id, from, to) {
  if (SERIES[id]) return Array.from({ length: Math.floor((to - from) / (10 * 60_000)) + 1 }, (_, i) => row(id, from + i * 600_000, SERIES[id](from + i * 600_000).toFixed(2)));
  if (LAMP_DAY[id]) {
    const out = [];
    let last;
    for (let t = from; t < to; t += 120_000) {
      const lamp = lampAt(id, t);
      if (Boolean(lamp) === Boolean(last) && out.length) continue;
      last = lamp;
      out.push(row(id, t, lamp ? 'on' : 'off'));
    }
    return out;
  }
  return states[id] ? [row(id, from, states[id].state)] : [];
}

export async function callApi(_method, path) {
  const url = new URL(path, 'http://demo');
  const [, kind, start] = url.pathname.match(/^\/(history\/period|logbook)\/(.+)$/) ?? [];
  if (kind === 'history/period') {
    const [from, to] = [Date.parse(decodeURIComponent(start)), Math.min(Date.now(), Date.parse(url.searchParams.get('end_time') ?? iso(Date.now())))];
    return (url.searchParams.get('filter_entity_id') ?? '').split(',').map((id) => historyOf(id, from, to)).filter((rows) => rows.length);
  }
  if (kind === 'logbook') {
    const only = url.searchParams.get('entity');
    const events = [['binary_sensor.hall_motion', 'detected motion', 'on', 0.05], ['light.living_room', 'turned on', 'on', 0.7], ['person.kim', 'left home', 'not_home', 1.6], ['binary_sensor.front_door', 'was closed', 'off', 2.2], ['binary_sensor.front_door', 'was opened', 'on', 2.21], ['person.alex', 'arrived at home', 'home', 3.4], ['light.office', 'turned off', 'off', 4.9], ['binary_sensor.kitchen_window', 'was closed', 'off', 7]];
    return events.filter(([id]) => !only || only === id).map(([id, message, state, ago]) => ({ when: iso(Date.now() - ago * HOUR), name: states[id].attributes.friendly_name, message, entity_id: id, domain: id.split('.')[0], state }));
  }
  return [];
}

function statistics({ statistic_ids: ids, start_time, end_time, period }) {
  const step = { '5minute': HOUR / 12, hour: HOUR, day: DAY, week: 7 * DAY, month: 30 * DAY }[period] ?? HOUR;
  const end = Math.min(Date.now(), end_time ? Date.parse(end_time) : Infinity);
  return Object.fromEntries(ids.map((id) => {
    const rows = [];
    let sum = 0;
    for (let start = Date.parse(start_time); start < end; start += step) {
      const stop = Math.min(end, start + step);
      if (COUNTERS[id]) {
        const grown = kwhSince(COUNTERS[id], start, stop);
        sum += grown;
        rows.push({ start, end: stop, change: grown, sum, state: sum });
      } else if (SERIES[id]) {
        const values = Array.from({ length: 12 }, (_, i) => SERIES[id](start + (i * (stop - start)) / 12));
        rows.push({ start, end: stop, min: Math.min(...values), max: Math.max(...values), mean: values.reduce((a, b) => a + b) / 12 });
      }
    }
    return [id, rows];
  }));
}

const CONDITIONS = ['partlycloudy', 'sunny', 'rainy', 'cloudy', 'sunny', 'partlycloudy', 'rainy'];
function forecast(type) {
  if (type === 'hourly') return Array.from({ length: 48 }, (_, i) => {
    const t = Math.floor(Date.now() / HOUR) * HOUR + i * HOUR;
    return { datetime: iso(t), condition: sunAt(t).elevation > 0 ? CONDITIONS[Math.floor(i / 8) % 7] : 'clear-night', temperature: +SERIES['sensor.outdoor_temperature'](t).toFixed(1), precipitation_probability: Math.round(60 * noise(i)), wind_speed: 11, humidity: 70 };
  });
  return CONDITIONS.map((condition, i) => ({ datetime: iso(midnight + i * DAY + 12 * HOUR), condition, temperature: 14 - (i % 4), templow: 6 - (i % 3), precipitation_probability: condition === 'rainy' ? 80 : 10 + 5 * i, wind_speed: 11 }));
}

/* ── The connection ───────────────────────────────────────── */

const registry = Object.keys(states).map((entity_id) => ({ entity_id, name: null, icon: null, area_id: areaOf(entity_id), device_id: null, labels: entity_id.endsWith('_power') ? ['energy'] : [] }));
const ANSWERS = {
  'config/area_registry/list': () => Object.entries(AREAS).map(([area_id, name]) => ({ area_id, name })),
  'config/entity_registry/list': () => registry,
  'config/device_registry/list': () => [],
  'config/label_registry/list': () => [{ label_id: 'energy', name: 'Energy' }],
  'recorder/statistics_during_period': statistics,
  'homeassistant_dashboard_studio/get_workspace': () => ({ workspace: window.workspace, revisions: {} }),
  'homeassistant_dashboard_studio/patch_workspace': () => ({ revisions: {} }),
  'homeassistant_dashboard_studio/list_versions': () => ({ versions: [] }),
};
const connection = {
  async sendMessagePromise(message) {
    if (ANSWERS[message.type]) return ANSWERS[message.type](message);
    if (message.type === 'call_service') {
      const id = [message.target?.entity_id ?? message.service_data?.entity_id].flat()[0];
      if (message.service === 'get_forecasts') return { response: { [id]: { forecast: forecast(message.service_data.type) } } };
      if (message.service === 'get_events') return { response: { [id]: { events: [['Paper bin', 1], ['Dentist, Alex', 2], ['Glass bin', 5]].map(([summary, day]) => ({ summary, start: iso(midnight + day * DAY).slice(0, 10), end: iso(midnight + (day + 1) * DAY).slice(0, 10) })) } } };
    }
    throw { code: 'unknown_command', message: `The demo does not know ${message.type}` };
  },
  async subscribeMessage(callback, message) {
    if (message.type === 'render_template') {
      const id = message.template.match(/states\('([^']+)'\)/)?.[1];
      const isDay = states['sun.sun'].state === 'above_horizon';
      const result = id ? Number.parseFloat(states[id]?.state).toFixed(1) : /Abend/.test(message.template) ? (isDay ? 'Tag' : 'Abend') : isDay ? 'True' : 'False';
      setTimeout(() => callback({ result, listeners: { all: false, domains: [], entities: id ? [id] : [], time: false } }));
    }
    return () => {};
  },
};

const dark = query.get('theme') !== 'light';
const makeHass = () => ({
  states: { ...states }, callService, callApi, connection, user: { name: 'Alex', is_admin: true }, language: 'en', locale: { language: 'en' },
  themes: { darkMode: dark, theme: 'default', themes: {} }, selectedTheme: { dark },
  config: { latitude: LATITUDE, longitude: LONGITUDE, unit_system: { temperature: '°C' }, version: 'demo', components: [] },
});

export function start(project) {
  // ?edit opens the Studio, everything else shows the dashboard like a card does.
  if (query.has('edit')) {
    element = document.createElement('homeassistant-dashboard-studio-panel');
    element.panel = { config: { project_id: project } };
  } else {
    element = document.createElement('homeassistant-dashboard-studio-card-impl');
    element.setConfig({ project });
  }
  publish();
  document.getElementById('app').append(element);
  // For trying things out in the console, and for the script that takes the pictures.
  window.demo = { states, set: change, callService };
  if (!query.get('at')) setInterval(() => {
    for (const id of Object.keys(SERIES)) states[id] = { ...states[id], state: SERIES[id](Date.now()).toFixed(states[id].attributes.unit_of_measurement === '°C' ? 1 : 0), last_updated: iso(Date.now()) };
    publish();
  }, 5_000);
}
