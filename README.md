# <img src="https://raw.githubusercontent.com/leofleischmann/Home-Assistant-Dashboard-Studio/main/images/icon.png" width="36" align="top" alt=""> Home Assistant Dashboard Studio

![Preview](https://raw.githubusercontent.com/leofleischmann/Home-Assistant-Dashboard-Studio/main/images/preview.png)

## The problem

Home Assistant dashboards are great for quick cards, but painful when you want **real UI code**: reusable components, live entity data, charts, and layouts you fully control. YAML and card stacks hit a ceiling fast.

## The solution

**Home Assistant Dashboard Studio** adds **custom panels** to Home Assistant with a built-in code editor and **live preview**. Each dashboard gets its **own sidebar entry** — two dashboards means two sidebar items, no manual panel setup. You write JSX against a small SDK (`@ha`, `@ha/ui`, `@ha/layout`, `@ha/format`), save in HA, and run it as a panel — **no Node.js on your HA server**, no `configuration.yaml` entry. Code survives HACS updates and normal backups.

Fresh installs ship a **showcase dashboard** (Widgets, Charts, Hooks, Layout, Format) as the default sidebar entry. You can add more dashboards anytime — each one appears in the sidebar automatically after you save.

---

## Install (HACS)

1. **HACS → Integrations → ⋮ → Custom repositories** → `https://github.com/leofleischmann/Home-Assistant-Dashboard-Studio` (category: **Integration**)
2. Install **Home Assistant Dashboard Studio** → restart HA
3. **Settings → Devices & services → Add integration** → **Home Assistant Dashboard Studio**

---

## Build a dashboard (in HA)

1. Sidebar → open a dashboard (e.g. **Dashboard** on first install)
2. **✎ Edit** — files + editor on the left, live preview on the right
3. **Ctrl/⌘ + S** to save · **◀ View** for fullscreen
4. **+ New** creates another dashboard; after saving, switch to it via the sidebar (new entry appears automatically)

```tsx
import { useEntity } from '@ha';
import { Stat } from '@ha/ui';
import { num } from '@ha/format';

export default function Dashboard() {
  const temp = useEntity('sensor.outdoor_temperature');
  return <Stat label="Outside" value={num(temp?.state)} unit="°C" />;
}
```

> `@ha/ui` widgets are importable (as above). But the **⚡ inserter doesn't import — it
> *ejects*:** it copies the widget's source into your dashboard, so nothing the SDK later
> changes or removes can break it. Both work; eject is the update-safe default.
>
> Developing with imports and want to *freeze* a file later (e.g. a widget got deprecated)?
> `npm run eject:imports -- <file…>` rewrites `@ha/ui` widget imports in the given files into
> editable `#region` blocks (imports merged in place, results validated). Pick exactly what
> to freeze: `--only A,B` / `--except A,B` choose widgets, `--list` shows what's ejectable per
> file, `--dry` previews. Unselected (nested) widgets stay imports. One-way by design.

### Run a dashboard as a Lovelace card (and make it your default)

Sidebar entries are **custom panels**, and HA's default-dashboard picker only
lists its own built-in panels plus Lovelace dashboards — a custom panel can never
appear there. The card closes that gap:

1. **Settings → Dashboards → Add dashboard**
2. Add a view of type **Panel (1 card)** — masonry/sections squeeze a dashboard into one column
3. **Add card → Manual**:

```yaml
type: custom:dashboard-studio-card
project: home                                    # omit → workspace's active project
height: calc(100vh - var(--header-height, 56px)) # omit → card shrinks to its content
```

From there it is an ordinary dashboard: selectable as the default, sortable in the
sidebar, per-user visibility. Editing stays in the panel; the card only renders.

No resource to register by hand — the integration injects a ~3 kB loader that
pulls the panel bundle in only once a card is actually rendered. After an update,
hard-reload the frontend once (HA's service worker caches the page that
references the loader).

| Topic | Notes |
| --- | --- |
| **Multiple dashboards** | One sidebar entry per project; rename updates the sidebar title on save |
| **Files** | Multi-file projects in the file panel; `./components/Card.tsx` imports work. ⌂ = entry file |
| **Insert entities** | **⚡ Sensor / Action** — value, service, template, ID, or **widgets (eject)** + gallery |
| **Widgets = eject** | The inserter copies a widget's source into your dashboard (folded `#region`, nested widgets cascade) and drops the `<Tag/>` — fully editable, and SDK changes can't break it. Importing from `@ha/ui` directly (as above) still works too. |
| **Modules** | `@ha`, `@ha/ui`, `@ha/layout`, `@ha/format`, `react` only |
| **Lovelace card** | `custom:dashboard-studio-card` renders a project inside a normal dashboard — see above |
| **Mobile** | View-only, no editor |

### SDK (short)

| Module | What you get |
| --- | --- |
| `@ha` | Entity hooks, history, logbook, weather, energy, templates, persistent state, `callService`, … |
| `@ha/ui` | Stats, charts, domain cards, featured widgets (`SunArc`, `Minitimeline`, …) — importable, but the inserter ejects them (update-safe) |
| `@ha/layout` | `PageShell`, `Tabs`, grids, routing helpers |
| `@ha/format` | Numbers, labels, time, icons |

Explore the **Hooks**, **Widgets**, and **Format** pages in the default dashboard. [Releases](https://github.com/leofleischmann/Home-Assistant-Dashboard-Studio/releases) for changelog.

---

## Local dev (optional)

Clone this repo (not the HACS zip), use **VS Code + live HA data**:

```bash
npm install
cp .env.local.example .env.local   # VITE_HASS_URL + long-lived token
npm run sync:pull                  # HA → ./dashboard/
npm run dev                        # preview + entity snippets
```

`npm run sync:watch` pushes on save. Windows: `studio.bat`. `./dashboard/` is gitignored (your workspace: one folder per dashboard, e.g. `./dashboard/home/`, plus `.studio.json`).

### SDK reference & AI tools

```bash
npm run gen:sdk-reference   # docs/sdk-reference.json + .md (no HA needed)
npm run gen:all               # SDK reference + entity types (needs .env.local)
```

After `sync:pull`, entity types (`ha-entities.d.ts`, `ENTITIES.md`) and `SDK-REFERENCE.json` land in `./dashboard/` next to your project.

**Cursor MCP** (optional): see [`mcp-server/README.md`](mcp-server/README.md) for live SDK + entity tools in the editor.

---

## Contributing to the panel itself

```bash
npm run build   # → custom_components/.../dashboard.v*.js + card-loader.v*.js (also
                #   regenerates the embedded default project + eject sources)
npm run lint    # ESLint — no-console, no-debugger, react-hooks rules
npm test        # Vitest — eject generator, freeze logic, CLI⇄studio + card-loader drift
```

Add a new importable module (`@ha/…`) in [`src/sdk/modules.ts`](src/sdk/modules.ts) — the
single manifest that the runtime registry, `tsconfig` paths, the compile-check and the SDK
reference all derive from (a test fails if they drift). New domain widgets ship their catalog
metadata in a `defineWidget()` descriptor right next to the component
(`cards/domain/<x>.widget.ts`), assembled in [`catalog/domain.ts`](src/sdk/ui/catalog/domain.ts) —
no separate metadata tree. Eject sources are generated automatically via
`npm run gen:eject-sources` (run by `build`) — no per-widget maintenance.
Starter dashboard: [`default-dashboard/`](default-dashboard/).

The Lovelace card lives in [`src/card.tsx`](src/card.tsx) and ships inside the panel
bundle. `custom_components/.../card-loader.v*.js` is generated during `build` from
[`scripts/card-loader-source.mjs`](scripts/card-loader-source.mjs) and registered with
`add_extra_js_url`: it loads on every frontend page but stays a few hundred lines, and
imports the bundle only when a card actually renders. Element tag and bundle URL are
mirrored across the card, the loader and `panels.py` — [`tests/card-loader.test.ts`](tests/card-loader.test.ts)
fails if they drift.

The `@ha` data layer is split by concern: `hass/sources/` (framework-agnostic
fetchers + caches), `hass/stores/` (reactive state singletons), and `hass/hooks/`
(the React bindings — the only layer that imports `react`; a test enforces this).
Stores share the `createListenerSet` / `createKeyedListeners` primitives in
[`src/sdk/internal/listeners.ts`](src/sdk/internal/listeners.ts).

CI ([`.github/workflows/validate.yml`](.github/workflows/validate.yml)) mirrors these: build,
lint, tests, and committed generated files / bundles in sync.
