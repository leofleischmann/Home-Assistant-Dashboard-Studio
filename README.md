# <img src="https://raw.githubusercontent.com/leofleischmann/Home-Assistant-Dashboard-Studio/main/images/icon.png" width="36" align="top" alt=""> Home Assistant Dashboard Studio

**Write your Home Assistant dashboard as real React code, in Home Assistant, with a live preview.**
The SDK takes care of the devices. You decide what it looks like.

![A 3D flat on a dashboard: dimming a lamp lights up the room in the model, rooms are coloured by temperature, a scene starts, and the timeline shows the flat over the last day](https://raw.githubusercontent.com/leofleischmann/Home-Assistant-Dashboard-Studio/main/images/loft.webp)

This is [`examples/loft`](examples/loft/), a dashboard like you can write one. The model is drawn by the
dashboard itself, without any library: lamps light up the rooms in their real colour and brightness,
the sun comes in through the right windows, and the timeline replays the last 24 hours: which lights were on,
how warm it was, where the sun stood.

| On the phone | Temperature | Movie night |
| :---: | :---: | :---: |
| <img src="https://raw.githubusercontent.com/leofleischmann/Home-Assistant-Dashboard-Studio/main/images/phone.webp" width="270" alt="The flat with the controls of the living room below it"> | <img src="https://raw.githubusercontent.com/leofleischmann/Home-Assistant-Dashboard-Studio/main/images/phone-temperature.webp" width="270" alt="The rooms coloured by temperature"> | <img src="https://raw.githubusercontent.com/leofleischmann/Home-Assistant-Dashboard-Studio/main/images/phone-movie.webp" width="270" alt="Zoomed into the living room, dimmed, the TV is on"> |

## One hook per device

```tsx
import { useLight } from '@ha';
import { Slider } from '@ha/ui';

export default function Lamp() {
  const lamp = useLight('light.living_room');
  return (
    <div>
      <button onClick={lamp.toggle}>{lamp.name}</button>
      <Slider {...lamp.brightness} />
      <Slider {...lamp.colorTemp} />
    </div>
  );
}
```

That is a complete dashboard, and it already does what usually takes the most work:

- **It answers at once.** Taps and drags show immediately and stay until the device confirms them. The slider does not jump back while a lamp is still fading.
- **It is easy on your network.** Dragging sends a few calls, not one per pixel.
- **It knows the device.** Limits, steps and features come from Home Assistant. A lamp without colour temperature simply gets no second slider.
- **It copes with failure.** If a device refuses, the value goes back and `lamp.error` says why.

There is the same for blinds, climate, fans, media players, switches, numbers and selects.

## Try it without Home Assistant

The repository comes with a simulated home. All you need is Node 22:

```bash
git clone https://github.com/leofleischmann/Home-Assistant-Dashboard-Studio.git
cd Home-Assistant-Dashboard-Studio
npm run demo
```

It opens the loft, the starter dashboard and the editor. No account, no token, no `npm install`.

## Install

1. **HACS → ⋮ → Custom repositories** → `https://github.com/leofleischmann/Home-Assistant-Dashboard-Studio`, type **Integration**
2. Install **Home Assistant Dashboard Studio** and restart Home Assistant (2026.5 or newer)
3. **Settings → Devices & services → Add integration → Home Assistant Dashboard Studio**

There is no Node.js on your server and nothing to add to `configuration.yaml`. Your code is stored in Home
Assistant, so it survives updates and is part of your normal backups.

## Write

![The editor: files on the left, code in the middle, the running dashboard on the right](https://raw.githubusercontent.com/leofleischmann/Home-Assistant-Dashboard-Studio/main/images/preview.png)

Open a dashboard from the sidebar and press **✎ Bearbeiten** (edit). Every change shows up next to the code, **Ctrl/⌘ + S** saves.
The editor's own buttons are in German for now; code, SDK and docs are in English.

- **Real projects:** several files, folders and imports, and exact versions of [npm packages](#npm-packages)
- **⚡ Inserter:** pick an entity and get the value, the action or a finished widget as code
- **🕘 History:** the last 20 versions of every dashboard, also of deleted ones
- **As many dashboards as you like:** each gets its own sidebar entry, or runs [as a Lovelace card](#as-a-lovelace-card)
- **Safe to share:** only admins can edit, everyone else just sees the dashboard. If two people edit the same one, you are asked before anything is replaced

## What is in the SDK

| Module | What you get |
| --- | --- |
| `@ha` | **Devices:** `useLight` `useCover` `useClimate` `useFan` `useMediaPlayer` `useSwitch` `useNumber` `useSelect`<br>**Data:** `useEntity` `useEntityHistory` `useEntityStatistics` `useEnergy` `useWeatherForecast` `useCalendarEvents` `useLogbook` `useTemplate`<br>**Home:** `useAreas` `useAreaEntities` `useEntitiesByDomain` `useEntitiesByLabel` `useSun`<br>**App:** `usePersistentState` `useHold` `useTheme` `haptic` `openMoreInfo` `callService` |
| `@ha/ui` | `Slider`, charts and 42 widgets, from a light tile to a 3D gauge |
| `@ha/layout` | Pages, tabs, grids, routing |
| `@ha/format` | Numbers, units, times, state names, icons |
| `@ha/debug` | Logging you can also read inside the dashboard |

Everything updates live and only redraws what changed. Your own components can use all of React.

The **starter dashboard** that comes with the installation walks you through widgets, charts and hooks, with your own data:

![The starter dashboard with a live sky, key figures and the weather](https://raw.githubusercontent.com/leofleischmann/Home-Assistant-Dashboard-Studio/main/images/starter.webp)

Widgets from the inserter are **copied into your dashboard**, not linked. You can change every line, and no later
update can break them. Importing them from `@ha/ui` works as well.

---

### npm packages

A project declares what it needs in `packages.json`:

```json
{ "date-fns": "4.1.0", "chroma-js": "3.1.2", "recharts": "2.15.0" }
```

and then imports it like any other module:

```tsx
import { format } from 'date-fns';
import chroma from 'chroma-js';
```

Exact versions only — a range would let a package change under a dashboard.

The integration downloads each package **once** and serves it from Home
Assistant itself, so dashboards keep working without internet and no CDN sees
what the household runs. Downloads are admin-only; until something is stored,
the panel falls back to the CDN, so a viewer still gets the dashboard. Packages
written for Node (e.g. `jszip`) are the exception: their polyfills still come from
the CDN on every load.

React packages work as well: their `react` import is bound to the panel's own
React, because two React copies break every hook. For the same reason `react`
itself and `@ha/*` cannot be listed here — the panel supplies them. A package that needs anything
else the panel cannot supply is refused with a message naming the dependency
instead of failing somewhere deep in the browser.

### As a Lovelace card

Sidebar entries are **custom panels**, and HA's default-dashboard picker only
lists its own built-in panels plus Lovelace dashboards — a custom panel can never
appear there. The card closes that gap, so a dashboard can also be your start page:

1. **Settings → Dashboards → Add dashboard**
2. Add a view of type **Panel (1 card)** — masonry/sections squeeze a dashboard into one column
3. **Add card → Manual**:

```yaml
type: custom:dashboard-studio-card
project: home # omit → workspace's active project
```

In a panel view the card fills the screen, so a tab bar at the bottom stays in
view. Elsewhere it is as high as its content. Set `height` to override that, e.g.
`height: 80vh`, or `height: auto` for the content height in a panel view.

From there it is an ordinary dashboard: selectable as the default, sortable in the
sidebar, per-user visibility. Editing stays in the panel; the card only renders.

No resource to register by hand — the integration injects a ~3 kB loader that
pulls the panel bundle in only once a card is actually rendered. After an update,
hard-reload the frontend once (HA's service worker caches the page that
references the loader).

### In your own editor

Clone the repository and work with your own Home Assistant data in VS Code:

```bash
npm install
cp .env.local.example .env.local   # URL and long-lived token
npm run sync:pull                  # Home Assistant → ./dashboard/
npm run dev                        # live preview
npm run sync:push                  # ./dashboard/ → Home Assistant
```

`sync:push` uploads only what changed and asks before it replaces a dashboard that was edited in Home Assistant
meanwhile. `sync:watch` uploads on save. `./dashboard/` is ignored by git, so your home stays private.

`sync:pull` also writes the types of all your entities and a reference of the SDK next to your code, which helps
editors and AI assistants alike. For those there is an [MCP server](mcp-server/README.md), too.
`npm run eject:imports -- <file>` turns widget imports into editable copies later on.

## Contributing

Bugs and ideas are welcome in the [issues](https://github.com/leofleischmann/Home-Assistant-Dashboard-Studio/issues). How the code is organised is described in
[CONTRIBUTING.md](CONTRIBUTING.md), what changed in the [releases](https://github.com/leofleischmann/Home-Assistant-Dashboard-Studio/releases).
