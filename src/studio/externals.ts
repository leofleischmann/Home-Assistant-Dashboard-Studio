// Loads the npm packages a project declares in `packages.json` and puts them
// into the module registry, so `import { format } from 'date-fns'` resolves in
// dashboard code exactly like an SDK module does.
//
// Order matters: `compileProject()` is synchronous, so everything a project
// imports has to be in the registry *before* compilation starts.

import * as ReactDom from 'react-dom';
import * as ReactDomClient from 'react-dom/client';
import { registry } from '../sdk/runtime';
import { hassStore } from '../sdk/hass/stores/hassStore';
import type { Project } from './project';
import {
  PACKAGES_FILE,
  SHIMMABLE,
  cdnUrl,
  importBase,
  parsePackages,
  rewriteImports,
  shimSource,
  stubTarget,
  type PackageSpec,
} from './packages';

const WS_VENDOR = 'homeassistant_dashboard_studio/vendor_packages';

/** name@version of everything already in the registry. */
const loaded = new Map<string, unknown>();
/** specifier -> blob URL of the module that re-exports the panel's own copy. */
const shimUrls = new Map<string, string>();

const specKey = ({ name, version }: PackageSpec): string => `${name}@${version}`;

function moduleFor(specifier: string): Record<string, unknown> | undefined {
  switch (specifier) {
    case 'react':
      return registry.react as Record<string, unknown>;
    case 'react/jsx-runtime':
    case 'react/jsx-dev-runtime':
      return registry['react/jsx-runtime'] as Record<string, unknown>;
    case 'react-dom':
      return ReactDom as unknown as Record<string, unknown>;
    case 'react-dom/client':
      return ReactDomClient as unknown as Record<string, unknown>;
    default:
      return undefined;
  }
}

/** Blob module that hands a package the panel's own React (via globalThis). */
function shimUrlFor(specifier: string): string | null {
  const cached = shimUrls.get(specifier);
  if (cached) return cached;

  const moduleObject = moduleFor(specifier);
  if (!moduleObject) return null;

  const globalName = `__hadsShim_${specifier.replace(/[^a-zA-Z0-9]/g, '_')}`;
  (globalThis as Record<string, unknown>)[globalName] = moduleObject;

  const url = URL.createObjectURL(
    new Blob([shimSource(moduleObject, globalName)], { type: 'text/javascript' }),
  );
  shimUrls.set(specifier, url);
  return url;
}

/**
 * Ask the integration for locally stored copies. Returns `name@version -> URL`.
 * An empty result is not an error — the CDN is the fallback.
 */
async function vendoredUrls(specs: PackageSpec[]): Promise<Record<string, string>> {
  const connection = hassStore.getHass()?.connection;
  if (!connection) return {};
  try {
    const res = await connection.sendMessagePromise<{ urls?: Record<string, string> }>({
      type: WS_VENDOR,
      packages: specs.map(({ name, version }) => ({ name, version })),
    });
    return res?.urls ?? {};
  } catch {
    // Older integration, no network on the server, … — fall back to the CDN.
    return {};
  }
}

/** Fetch the package, following esm.sh's stub to the self-contained bundle. */
async function fetchBundle(
  spec: PackageSpec,
  url: string,
): Promise<{ code: string; baseUrl: string }> {
  let current = url;
  for (let hop = 0; hop < 3; hop += 1) {
    const response = await fetch(current);
    if (!response.ok) {
      throw new Error(`${spec.name}@${spec.version}: HTTP ${response.status} von ${current}`);
    }
    const code = await response.text();
    const baseUrl = importBase(response.url || current);
    const next = stubTarget(code);
    if (!next) return { code, baseUrl };
    current = new URL(next, baseUrl).href;
  }
  throw new Error(`${spec.name}@${spec.version}: zu viele Weiterleitungen`);
}

async function loadPackage(spec: PackageSpec, url: string): Promise<unknown> {
  const bundle = await fetchBundle(spec, url);

  const { code, unresolved } = rewriteImports(bundle.code, {
    baseUrl: bundle.baseUrl,
    resolveBare: shimUrlFor,
  });
  if (unresolved.length > 0) {
    throw new Error(
      `${spec.name}@${spec.version} braucht ${unresolved.join(', ')} – ` +
        `davon kann das Panel nur ${SHIMMABLE.join(', ')} bereitstellen.`,
    );
  }

  const blobUrl = URL.createObjectURL(new Blob([code], { type: 'text/javascript' }));
  let namespace: Record<string, unknown>;
  try {
    namespace = (await import(/* @vite-ignore */ blobUrl)) as Record<string, unknown>;
  } finally {
    URL.revokeObjectURL(blobUrl);
  }

  // Sucrase compiles `import chroma from 'chroma-js'` to CommonJS interop, which
  // only hands through the real default export when `__esModule` is set. A module
  // namespace object does not carry that flag, so a callable default would end up
  // wrapped in `{ default: namespace }`.
  return { ...namespace, __esModule: true };
}

/**
 * Resolve every package a project declares and register it.
 * Throws with a readable message — the Studio shows it like a compile error.
 */
export async function preloadPackages(project: Project): Promise<void> {
  const specs = parsePackages(project.files[PACKAGES_FILE]);
  if (specs.length === 0) return;

  const missing = specs.filter((spec) => !loaded.has(specKey(spec)));
  const urls = missing.length > 0 ? await vendoredUrls(missing) : {};

  await Promise.all(
    missing.map(async (spec) => {
      const module = await loadPackage(spec, urls[specKey(spec)] ?? cdnUrl(spec));
      loaded.set(specKey(spec), module);
    }),
  );

  // Assign after loading so a failed package never half-registers.
  for (const spec of specs) registry[spec.name] = loaded.get(specKey(spec));
}

/** Package names currently importable — for the editor's module cheat sheet. */
export function loadedPackageNames(): string[] {
  return [...loaded.keys()].map((key) => key.slice(0, key.lastIndexOf('@')));
}
