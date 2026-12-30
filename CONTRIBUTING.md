# Contributing

```bash
npm install
npm run demo    # the Studio with a simulated home, no Home Assistant needed
npm run build   # → custom_components/.../dashboard.v*.js + card-loader.v*.js (also
                #   regenerates the embedded default project + eject sources)
npm run lint    # ESLint — no-console, no-debugger, react-hooks rules
npm test        # Vitest — eject generator, freeze logic, saving, CLI⇄studio + card-loader drift
npm run test:python   # integration — admin check, conflicts, history (no HA install needed)
```

Add a new importable module (`@ha/…`) in [`src/sdk/modules.ts`](src/sdk/modules.ts) — the
single manifest that the runtime registry, `tsconfig` paths, the compile-check and the SDK
reference all derive from (a test fails if they drift). New domain widgets ship their catalog
metadata in a `defineWidget()` descriptor right next to the component
(`cards/domain/<x>.widget.ts`), assembled in [`catalog/domain.ts`](src/sdk/ui/catalog/domain.ts) —
no separate metadata tree. Eject sources are generated automatically via
`npm run gen:eject-sources` (run by `build`) — no per-widget maintenance.
Starter dashboard: [`default-dashboard/`](default-dashboard/).

npm packages: [`src/studio/packages.mjs`](src/studio/packages.mjs) holds the manifest rules,
the CDN url and the import rewrite (plain JS, shared with the Node compile check like
`moduleResolve.mjs`). [`src/studio/externals.ts`](src/studio/externals.ts) loads a package
before `compileProject()` runs — that call is synchronous, so everything a project imports
has to be in the registry first. [`vendor.py`](custom_components/homeassistant_dashboard_studio/vendor.py)
stores the downloads under `.storage`; it mirrors the naming rules, and
[`tests/packages.test.ts`](tests/packages.test.ts) fails if the two drift.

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

Controls are built in three steps: [`stores/controlStore.ts`](src/sdk/hass/stores/controlStore.ts) keeps what the user
asked for until the device confirms it, [`sources/controlFields.ts`](src/sdk/hass/sources/controlFields.ts) describes per
device what can be read and which service changes it, and [`hooks/controls.ts`](src/sdk/hass/hooks/controls.ts) turns both
into hooks. A new kind of device only needs a description and a hook.

CI ([`.github/workflows/validate.yml`](.github/workflows/validate.yml)) mirrors these: build,
lint, tests, and committed generated files / bundles in sync.

## Pictures in the README

`npm run demo:images` takes them all from the simulated home in [`demo/home.js`](demo/home.js). It needs Chrome or
Edge, and ffmpeg. `npm run demo:images phone.webp` renews a single one. Please do not add screenshots of a real home:
names, devices and who is at home end up in them faster than one thinks.

## Reference for the SDK

```bash
npm run gen:sdk-reference   # docs/sdk-reference.json and .md, no Home Assistant needed
npm run gen:all             # also the types of your entities (needs .env.local)
npm run doctor              # compares a running Home Assistant with this checkout
```
