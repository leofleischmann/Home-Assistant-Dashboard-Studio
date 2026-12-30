/** Colours for temperatures. Rooms lie between 18 and 25 degrees, so that is where the steps are fine. */
const STOPS: readonly { at: number; rgb: readonly [number, number, number] }[] = [
  { at: 17, rgb: [63, 112, 216] }, { at: 19.5, rgb: [58, 164, 214] }, { at: 21.3, rgb: [66, 178, 128] },
  { at: 23, rgb: [218, 190, 70] }, { at: 25, rgb: [240, 134, 50] }, { at: 27, rgb: [221, 66, 62] },
];
export const HEAT_RANGE = [STOPS[0].at, STOPS[STOPS.length - 1].at] as const;

export function heatColor(value: number): number[] {
  const next = STOPS.findIndex(({ at }) => at >= value);
  if (next <= 0) return [...STOPS[next === 0 ? 0 : STOPS.length - 1].rgb];
  const [low, high] = [STOPS[next - 1], STOPS[next]];
  const share = (value - low.at) / (high.at - low.at);
  return low.rgb.map((c, i) => c + (high.rgb[i] - c) * share);
}

export const heatGradient = `linear-gradient(90deg, ${STOPS.map(({ at, rgb }) =>
  `rgb(${rgb.join(' ')}) ${Math.round(((at - HEAT_RANGE[0]) / (HEAT_RANGE[1] - HEAT_RANGE[0])) * 100)}%`).join(', ')})`;
