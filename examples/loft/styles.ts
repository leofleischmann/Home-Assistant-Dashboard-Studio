/** Colours come from the Home Assistant theme, so light and dark both work. */
export const STYLES = `
/* Reacts to its own width, not the window's: it also has to fit next to the editor. */
.lo-root { container-type: inline-size; }
.lo {
  --lo-line: color-mix(in srgb, var(--rd-text) 13%, transparent);
  --lo-soft: color-mix(in srgb, var(--rd-text) 62%, transparent);
  display: grid; grid-template-columns: minmax(0, 1fr) 372px; grid-template-rows: auto minmax(0, 1fr) auto;
  grid-template-areas: "head head" "house panel" "time panel"; gap: 0 36px; height: 100%; padding: 26px 36px 22px;
  background: radial-gradient(90% 75% at 34% 46%, color-mix(in srgb, var(--rd-text) 7%, var(--rd-bg)), var(--rd-bg) 72%);
  font-size: 14px; line-height: 1.35; font-variant-numeric: tabular-nums; overflow: auto;
}
.lo h1, .lo h2, .lo p, .lo dl, .lo dd { margin: 0; }
.lo button { font: inherit; color: inherit; cursor: pointer; }
.lo button:focus-visible, .lo-time__track:focus-visible { outline: 2px solid var(--rd-accent); outline-offset: 2px; }
.lo-chip { min-height: 36px; padding: 0 14px; border: 1px solid var(--lo-line); border-radius: 18px; background: color-mix(in srgb, var(--rd-bg) 70%, transparent); font-weight: 550; white-space: nowrap; transition: background 0.18s ease; }
.lo-chip:hover, .lo-buttons button:hover { background: color-mix(in srgb, var(--rd-text) 10%, transparent); }
.lo-chip[aria-pressed='true'] { background: var(--rd-text); color: var(--rd-bg); }

.lo-head { grid-area: head; display: flex; align-items: center; gap: 18px; }
.lo-head h1, .lo-head p, .lo-head dd { white-space: nowrap; }
.lo-head h1 { font-size: 26px; font-weight: 640; letter-spacing: -0.025em; }
.lo-head p { color: var(--lo-soft); }
.lo-head nav { display: flex; gap: 8px; margin-left: 14px; }
.lo-head dl { display: flex; gap: 28px; margin-left: auto; }
.lo-head dt { color: var(--lo-soft); font-size: 12px; }
.lo-head dd { font-size: 17px; font-weight: 620; letter-spacing: -0.01em; }

.lo-house { grid-area: house; position: relative; min-height: 320px; overflow: hidden; touch-action: none; user-select: none; -webkit-user-select: none; cursor: grab; }
.lo-house:active { cursor: grabbing; }
.lo-house canvas { position: absolute; inset: 0; width: 100%; height: 100%; mask-image: linear-gradient(transparent, #000 16px, #000 calc(100% - 20px), transparent); }
.lo-house__room, .lo-house__watt { position: absolute; left: 0; top: 0; white-space: nowrap; will-change: transform; transition: opacity 0.16s ease; text-shadow: 0 0 8px var(--rd-bg), 0 0 3px var(--rd-bg); }
.lo-house__room { display: grid; justify-items: center; min-width: 44px; padding: 5px 7px; border: 0; border-radius: 9px; background: none; font-size: 13px !important; font-weight: 550 !important; line-height: 1.2 !important; }
.lo-house__room b { font-size: 18px; font-weight: 640; letter-spacing: -0.01em; }
.lo-house__room.is-bright { color: #1d150b; text-shadow: 0 0 9px rgb(238 208 164), 0 0 4px rgb(238 208 164); }
.lo-house__watt { font-size: 11px; font-weight: 600; opacity: 0.8; pointer-events: none; }
.lo-house .is-hidden { opacity: 0; pointer-events: none; }
.lo-house__back { position: absolute; left: 0; top: 14px; }
.lo-house__mode { position: absolute; right: 0; bottom: 10px; display: flex; align-items: center; gap: 14px; }
.lo-house__scale { display: flex; align-items: center; gap: 7px; color: var(--lo-soft); font-size: 12px; font-weight: 600; }
.lo-house__scale i { width: 92px; height: 6px; border-radius: 3px; }

.lo-panel { grid-area: panel; align-self: center; display: grid; gap: 18px; animation: lo-in 0.28s ease-out; }
@keyframes lo-in { from { opacity: 0; transform: translateY(6px); } }
.lo-panel__head { display: flex; align-items: baseline; justify-content: space-between; }
.lo-panel__head h2 { font-size: 22px; font-weight: 640; letter-spacing: -0.02em; }
.lo-panel__head p { font-size: 22px; font-weight: 640; letter-spacing: -0.02em; }
.lo-panel__head span { margin-left: 8px; color: var(--lo-soft); font-size: 15px; font-weight: 500; }
.lo-spark { min-height: 64px; padding-bottom: 14px; border-bottom: 1px solid var(--lo-line); }
.lo-spark svg { display: block; width: 100%; height: 44px; }
.lo-spark path { fill: none; stroke: var(--lo-soft); stroke-width: 1.6; vector-effect: non-scaling-stroke; stroke-linejoin: round; }
.lo-spark small, .lo-row small { color: var(--lo-soft); font-size: 12px; font-weight: 450; }
.lo-spark small { display: flex; justify-content: space-between; margin-top: 5px; }
.lo-block { display: grid; grid-template-columns: 104px 1fr; gap: 10px; --rd-control-height: 47px; --rd-control-radius: 14px; }
.lo-block__sliders { display: grid; gap: 10px; align-content: center; }
.lo-power { display: grid; place-items: center; min-height: 104px; border: 1px solid var(--lo-line); border-radius: 18px; background: none; transition: background 0.25s ease, color 0.25s ease; }
.lo-power svg { width: 30px; height: 30px; }
.lo-power.is-on { border-color: transparent; background: rgb(var(--lo-glow)); color: #1d150b !important; }
.lo-row { display: grid; grid-template-columns: 104px 1fr auto; align-items: center; gap: 10px; min-height: 44px; --rd-control-height: 34px; --rd-control-radius: 10px; --rd-control-fill: color-mix(in srgb, var(--rd-text) 46%, var(--rd-bg)); }
.lo-row > span, .lo-row small { display: block; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
.lo-row > span { min-width: 0; font-weight: 580; }
.lo-buttons { display: flex; gap: 2px; margin-right: -8px; }
.lo-buttons button { display: grid; place-items: center; width: 34px; height: 38px; padding: 0; border: 0; border-radius: 10px; background: none; }
.lo-target { min-width: 52px; font-size: 17px; font-weight: 640; text-align: right; }

.lo-time { grid-area: time; margin-top: 8px; }
.lo-time header { display: flex; align-items: center; gap: 14px; min-height: 40px; }
.lo-time strong { font-size: 17px; font-weight: 640; }
.lo-time__track { position: relative; padding: 8px 0 20px; cursor: ew-resize; touch-action: none; }
.lo-time__lanes { display: grid; gap: 3px; padding: 7px 0; border-radius: 8px; background-color: color-mix(in srgb, var(--rd-text) 5%, transparent); overflow: hidden; }
.lo-time__lanes span { position: relative; height: 7px; }
.lo-time__lanes i { position: absolute; top: 0; bottom: 0; min-width: 2px; border-radius: 2px; background: rgb(240 184 118 / 0.85); }
.lo-time__track > b { position: absolute; top: 2px; bottom: 15px; width: 2px; margin-left: -1px; border-radius: 1px; background: var(--rd-text); }
.lo-time__track > b::before { content: ''; position: absolute; left: -5px; top: -5px; width: 12px; height: 12px; border-radius: 50%; background: inherit; }
.lo-time__track > small { position: absolute; bottom: 0; transform: translateX(-50%); color: var(--lo-soft); font-size: 11px; }

@container (max-width: 899px) {
  .lo { grid-template-columns: minmax(0, 1fr); grid-template-rows: auto minmax(300px, 1fr) auto auto; grid-template-areas: "head" "house" "panel" "time"; gap: 0; padding: 14px 16px 12px; }
  .lo-head { flex-wrap: wrap; gap: 0 12px; }
  .lo-head h1 { font-size: 22px; }
  .lo-head nav { order: 3; width: 100%; margin: 8px 0 0; }
  .lo-head dl { gap: 0; }
  .lo-head dl div + div, .lo-head dt { display: none; }
  .lo-house { min-height: 0; margin: 0 -16px; }
  .lo-house__room { font-size: 12px !important; }
  .lo-house__room b { font-size: 15px; }
  .lo-house__back { left: 16px; }
  .lo-house__mode { right: 16px; }
  .lo-panel { gap: 12px; align-self: auto; }
  .lo-spark { display: none; }
  .lo-block { grid-template-columns: 76px 1fr; }
  .lo-row { grid-template-columns: 84px 1fr auto; }
}
@media (prefers-reduced-motion: reduce) { .lo-panel { animation: none; } }
`;
