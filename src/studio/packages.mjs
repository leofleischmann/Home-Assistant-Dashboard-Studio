// npm packages for dashboard projects: manifest, URL building, and the rewrite
// that binds a package's React import to the panel's own React instance.
//
// Plain JS (like moduleResolve.mjs) so the in-browser loader, the Node-side
// compile check and the vendoring scripts share one implementation; types come
// from the sibling packages.d.ts.

/** File a project declares its dependencies in. */
export const PACKAGES_FILE = 'packages.json';

/** esm.sh builds one self-contained file per package with `?bundle`. */
const CDN = 'https://esm.sh';
const TARGET = 'es2022';

/**
 * Kept out of the bundle so a package binds to the panel's React instead of
 * pulling its own copy — two React instances break every hook.
 */
export const EXTERNALS = ['react', 'react-dom'];

/** Specifiers a package may import and that the panel can supply itself. */
export const SHIMMABLE = [
  'react',
  'react/jsx-runtime',
  'react/jsx-dev-runtime',
  'react-dom',
  'react-dom/client',
];

const NAME_RE = /^(?:@[a-z0-9][\w.-]*\/)?[a-z0-9][\w.-]*$/i;
/**
 * Supplied by the panel itself. The module registry is shared, so a package of
 * the same name would replace it for every dashboard — and a second React
 * breaks every hook.
 */
const isBuiltIn = (name) => name === 'react' || name.startsWith('@ha/');

/** Exact versions only — a range would make the vendored copy ambiguous. */
const VERSION_RE = /^\d+\.\d+\.\d+(?:-[\w.]+)?$/;

const STUB_MAX_BYTES = 2000;
const STUB_TARGET_RE = /export\s*\*\s*from\s*["'](\/[^"']+\.mjs)["']/;

/** `from"x"`, `import"x"`, `import("x")`, `export … from "x"`. */
const SPECIFIER_RE = /\b(from|import|export)(\s*\(\s*|\s+|\s*)(['"])([^'"\n]+)\3/g;

/**
 * Minified bundles often contain English `"… from ".concat(x,"…")` which the
 * regex above also matches. Real module specifiers are URLs, relative paths,
 * or bare package names — everything else is left untouched.
 */
function looksLikeSpecifier(specifier) {
  if (/^(?:https?:|blob:|data:)/.test(specifier)) return true;
  if (/^\.{0,2}\//.test(specifier)) return true;
  return /^(?:@[a-zA-Z0-9][\w.-]*\/)?[a-zA-Z0-9][\w.-]*(?:\/[\w.+\-]+)*$/.test(
    specifier,
  );
}

export class PackageManifestError extends Error {}

/**
 * Parse `packages.json`. Shape: `{ "date-fns": "4.1.0" }`.
 * Returns an empty list when the project declares no packages.
 */
export function parsePackages(source) {
  if (source === undefined || source === null || String(source).trim() === '') return [];

  let data;
  try {
    data = JSON.parse(source);
  } catch (err) {
    throw new PackageManifestError(
      `${PACKAGES_FILE} ist kein gültiges JSON: ${err.message}`,
    );
  }
  if (!data || typeof data !== 'object' || Array.isArray(data)) {
    throw new PackageManifestError(
      `${PACKAGES_FILE} muss ein Objekt sein, z. B. { "date-fns": "4.1.0" }.`,
    );
  }

  const specs = [];
  for (const [name, version] of Object.entries(data)) {
    if (!NAME_RE.test(name)) {
      throw new PackageManifestError(`Ungültiger Paketname "${name}".`);
    }
    if (isBuiltIn(name)) {
      throw new PackageManifestError(
        `"${name}" stellt das Panel selbst bereit – bitte aus ${PACKAGES_FILE} entfernen.`,
      );
    }
    if (typeof version !== 'string' || !VERSION_RE.test(version)) {
      throw new PackageManifestError(
        `"${name}": "${String(version)}" – bitte eine exakte Version angeben ` +
          `(z. B. "4.1.0"), keinen Bereich wie "^4": sonst ändert sich das Paket ` +
          `unter dem Dashboard weg.`,
      );
    }
    specs.push({ name, version });
  }
  return specs;
}

/** Public CDN URL for a package — also what the integration downloads. */
export function cdnUrl({ name, version }) {
  return `${CDN}/${name}@${version}?bundle&target=${TARGET}&external=${EXTERNALS.join(',')}`;
}

/**
 * What the imports inside a package file are relative to. A stored copy is
 * served by Home Assistant but was written for the CDN: its `/node/buffer.mjs`
 * exists only there.
 */
export function importBase(url) {
  return url.startsWith(`${CDN}/`) ? url : `${CDN}/`;
}

/** Filesystem/URL-safe name for the vendored copy. */
export function vendorFileName({ name, version }) {
  return `${name.replace(/\//g, '__')}@${version}.mjs`;
}

/**
 * `?bundle` answers with a tiny stub that re-exports the real, self-contained
 * file. Returns that path, or null when `code` already is the bundle.
 *
 * Following it matters: the stub's own imports are all we could rewrite, while
 * the bundle underneath is what actually imports React.
 */
export function stubTarget(code) {
  if (code.length > STUB_MAX_BYTES) return null;
  const match = STUB_TARGET_RE.exec(code);
  return match ? match[1] : null;
}

/**
 * Rewrite the import specifiers of a downloaded package so the file can be
 * imported as a blob (where relative and root-absolute paths would resolve
 * against the panel's own origin instead of the CDN).
 *
 * - already absolute (http/blob/data) -> untouched
 * - relative or root-absolute -> resolved against `baseUrl`
 * - bare -> `resolveBare` (the React shims); anything else is reported, so the
 *   user sees which dependency is missing instead of an opaque 404 later.
 */
export function rewriteImports(code, { baseUrl, resolveBare }) {
  const unresolved = new Set();

  const out = code.replace(
    SPECIFIER_RE,
    (full, keyword, gap, quote, specifier) => {
      // `"load from ".concat(d,"…")` is not an import — see looksLikeSpecifier.
      if (!looksLikeSpecifier(specifier)) return full;

      const rewrite = (url) => `${keyword}${gap}${quote}${url}${quote}`;

      if (/^(?:https?:|blob:|data:)/.test(specifier)) return full;

      if (/^\.{0,2}\//.test(specifier)) {
        if (!baseUrl) {
          unresolved.add(specifier);
          return full;
        }
        return rewrite(new URL(specifier, baseUrl).href);
      }

      const url = resolveBare(specifier);
      if (url) return rewrite(url);
      unresolved.add(specifier);
      return full;
    },
  );

  return { code: out, unresolved: [...unresolved] };
}

/**
 * Module source that re-exports a live module object through `globalThis`.
 * Generated from the real module, so it always matches the React the panel ships.
 */
export function shimSource(moduleObject, globalName) {
  const named = Object.keys(moduleObject).filter(
    (key) => key !== 'default' && /^[A-Za-z_$][\w$]*$/.test(key),
  );
  return [
    `const M = globalThis[${JSON.stringify(globalName)}];`,
    `export default M.default ?? M;`,
    ...named.map((key) => `export const ${key} = M[${JSON.stringify(key)}];`),
  ].join('\n');
}
