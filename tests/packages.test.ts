import { describe, it, expect } from 'vitest';
import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import {
  PACKAGES_FILE,
  PackageManifestError,
  cdnUrl,
  importBase,
  parsePackages,
  rewriteImports,
  shimSource,
  stubTarget,
  vendorFileName,
} from '../src/studio/packages.mjs';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..');
const read = (rel: string) => readFileSync(join(ROOT, rel), 'utf8');

describe('packages.json manifest', () => {
  it('reads exact versions', () => {
    expect(parsePackages('{"date-fns":"4.1.0","@scope/pkg":"1.0.0-beta.1"}')).toEqual([
      { name: 'date-fns', version: '4.1.0' },
      { name: '@scope/pkg', version: '1.0.0-beta.1' },
    ]);
  });

  it('treats a missing or empty manifest as "no packages"', () => {
    expect(parsePackages(undefined)).toEqual([]);
    expect(parsePackages('   ')).toEqual([]);
  });

  it('rejects ranges — a vendored copy has to be unambiguous', () => {
    expect(() => parsePackages('{"date-fns":"^4"}')).toThrow(PackageManifestError);
    expect(() => parsePackages('{"date-fns":"latest"}')).toThrow(/exakte Version/);
  });

  it('rejects malformed input with a readable message', () => {
    expect(() => parsePackages('{')).toThrow(new RegExp(PACKAGES_FILE));
    expect(() => parsePackages('[]')).toThrow(/muss ein Objekt sein/);
    expect(() => parsePackages('{"../evil":"1.0.0"}')).toThrow(/Ungültiger Paketname/);
  });

  it('refuses to replace modules the panel supplies', () => {
    expect(() => parsePackages('{"react":"19.0.0"}')).toThrow(/"react".*Panel/);
    expect(() => parsePackages('{"@ha/ui":"1.0.0"}')).toThrow(/"@ha\/ui".*Panel/);
    expect(parsePackages('{"react-countup":"6.5.3"}')).toHaveLength(1);
  });
});

describe('CDN + vendor naming', () => {
  it('pins version, target and externals in the CDN url', () => {
    const url = cdnUrl({ name: 'date-fns', version: '4.1.0' });
    expect(url).toContain('/date-fns@4.1.0');
    expect(url).toContain('bundle');
    expect(url).toContain('external=react,react-dom');
  });

  it('keeps scoped names filesystem-safe', () => {
    expect(vendorFileName({ name: '@scope/pkg', version: '1.2.3' })).toBe(
      '@scope__pkg@1.2.3.mjs',
    );
  });
});

describe('esm.sh stub', () => {
  it('finds the real bundle behind the stub', () => {
    const stub =
      'import "/countup.js@^2.8.0?target=es2022";\n' +
      'export * from "/react-countup@6.5.3/X/es2022/react-countup.bundle.mjs";\n';
    expect(stubTarget(stub)).toBe('/react-countup@6.5.3/X/es2022/react-countup.bundle.mjs');
  });

  it('leaves a real bundle alone', () => {
    expect(stubTarget('const a=1;'.repeat(500))).toBeNull();
  });
});

describe('import rewriting', () => {
  const shim = (specifier: string) => (specifier === 'react' ? 'blob:SHIM' : null);
  const baseUrl = 'https://esm.sh/pkg@1.0.0/es2022/pkg.bundle.mjs';

  it('binds react to the panel instance', () => {
    const { code, unresolved } = rewriteImports('import{useState}from"react";', {
      baseUrl,
      resolveBare: shim,
    });
    expect(code).toBe('import{useState}from"blob:SHIM";');
    expect(unresolved).toEqual([]);
  });

  it('absolutizes paths that a blob module could not resolve', () => {
    const { code } = rewriteImports('export*from"/a/b.mjs";import"./c.mjs";', {
      baseUrl,
      resolveBare: shim,
    });
    expect(code).toContain('"https://esm.sh/a/b.mjs"');
    expect(code).toContain('"https://esm.sh/pkg@1.0.0/es2022/c.mjs"');
  });

  it('sends the CDN paths of a locally stored package to the CDN', () => {
    // jszip@3.10.1 as served from Home Assistant still imports esm.sh polyfills.
    const { code } = rewriteImports('import{Buffer}from"/node/buffer.mjs";', {
      baseUrl: importBase('http://ha.local:8123/homeassistant_dashboard_studio/vendor/jszip@3.10.1.mjs'),
      resolveBare: shim,
    });
    expect(code).toBe('import{Buffer}from"https://esm.sh/node/buffer.mjs";');
    expect(importBase(baseUrl)).toBe(baseUrl);
  });

  it('leaves absolute urls untouched', () => {
    const source = 'import"https://example.com/x.js";';
    expect(rewriteImports(source, { baseUrl, resolveBare: shim }).code).toBe(source);
  });

  it('reports dependencies the panel cannot supply', () => {
    const { unresolved } = rewriteImports('import"vue";import"react";', {
      baseUrl,
      resolveBare: shim,
    });
    expect(unresolved).toEqual(['vue']);
  });

  it('ignores English "from" inside minified .concat string chains (Rive etc.)', () => {
    const source =
      'console.warn("Failed to load WASM from ".concat(d," (").concat(T.message,")"));' +
      'import{useState}from"react";';
    const { code, unresolved } = rewriteImports(source, {
      baseUrl,
      resolveBare: shim,
    });
    expect(unresolved).toEqual([]);
    expect(code).toContain('"Failed to load WASM from ".concat(d,');
    expect(code).toContain('from"blob:SHIM"');
  });
});

describe('react shim module', () => {
  it('re-exports default and named bindings from globalThis', () => {
    const source = shimSource({ default: {}, useState: () => {}, 'not-ident': 1 }, '__X');
    expect(source).toContain('const M = globalThis["__X"];');
    expect(source).toContain('export default M.default ?? M;');
    expect(source).toContain('export const useState = M["useState"];');
    expect(source).not.toContain('not-ident');
  });
});

// The integration downloads the same files, so its copies of these rules have
// to agree — a rename on one side would silently vendor under a wrong name.
describe('vendor.py mirrors the JS rules', () => {
  const python = read('custom_components/homeassistant_dashboard_studio/vendor.py');

  it('uses the same name and version patterns', () => {
    expect(python).toContain(r`^(?:@[a-z0-9][\w.-]*/)?[a-z0-9][\w.-]*$`);
    expect(python).toContain(r`^\d+\.\d+\.\d+(?:-[\w.]+)?$`);
  });

  it('builds the same file name and CDN url', () => {
    expect(python).toContain(`{name.replace('/', '__')}@{version}.mjs`);
    expect(python).toContain('?bundle&target={CDN_TARGET}&external={CDN_EXTERNALS}');
    expect(python).toContain('CDN_EXTERNALS = "react,react-dom"');
  });
});

/** Tagged template so the regex sources above stay readable. */
function r(strings: TemplateStringsArray): string {
  return strings.raw.join('');
}
