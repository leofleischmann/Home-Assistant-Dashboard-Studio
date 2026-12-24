import type { ComponentType } from 'react';
import { transform } from 'sucrase';
import { availableModules, registry } from '../sdk/runtime';
import { PACKAGES_FILE } from './packages';
import { sameFiles, type Project } from './project';
import { extractImports, resolveModule } from './moduleResolve';

interface ModuleEntry {
  exports: Record<string, unknown>;
  source: string;
}

interface TranspileEntry {
  source: string;
  code: string;
}

function resolve(files: Record<string, string>, importer: string, request: string): string {
  const resolved = resolveModule(files, importer, request, (r) => r in registry);
  if (resolved === null) {
    if (!request.startsWith('.')) {
      throw new Error(
        `Unbekanntes Modul '${request}' (importiert in ${importer}). ` +
          `Entweder ein SDK-Modul (${availableModules.join(', ')}) oder in ` +
          `${PACKAGES_FILE} eintragen, z. B. { "${request}": "1.2.3" }.`,
      );
    }
    throw new Error(
      `Datei nicht gefunden: '${request}' (importiert in ${importer})`,
    );
  }
  return resolved;
}

/**
 * Compiles whole projects (virtual filesystems) into live components — in the
 * browser, no bundler. Each file is transpiled by Sucrase; `import`s resolve
 * against the built-in registry (@ha, react, …) OR against your other files.
 *
 * A compiler caches modules by path, so it must only ever see one project at a
 * time: two dashboards may both have a `dashboard.tsx`.
 */
function createCompiler() {
  /** Persistent caches survive across debounced recompiles. */
  const transpileCache = new Map<string, TranspileEntry>();
  const moduleCache = new Map<string, ModuleEntry>();
  /** path -> set of modules that import it (directly). */
  const dependents = new Map<string, Set<string>>();

  function transpile(path: string, source: string): string {
    const cached = transpileCache.get(path);
    if (cached && cached.source === source) return cached.code;

    const code = transform(source, {
      transforms: ['typescript', 'jsx', 'imports'],
      jsxRuntime: 'automatic',
      production: true,
      filePath: path,
    }).code;

    transpileCache.set(path, { source, code });
    return code;
  }

  function invalidateModule(path: string): void {
    moduleCache.delete(path);
    transpileCache.delete(path);
    const deps = dependents.get(path);
    // Before recursing, or modules that import each other never come to an end.
    dependents.delete(path);
    if (deps) {
      for (const dependent of deps) invalidateModule(dependent);
    }
  }

  function clearDependentsOf(importer: string): void {
    for (const set of dependents.values()) {
      set.delete(importer);
    }
  }

  function registerDependency(importer: string, imported: string): void {
    if (imported in registry) return;
    let set = dependents.get(imported);
    if (!set) {
      set = new Set();
      dependents.set(imported, set);
    }
    set.add(importer);
  }

  /** Drop all caches (e.g. when switching projects). */
  function clear(): void {
    transpileCache.clear();
    moduleCache.clear();
    dependents.clear();
  }

  /**
   * Pass a file path to incrementally invalidate only that file and its
   * dependents; pass `'all'` for a full rebuild; omit the argument to reuse
   * caches.
   */
  function compile(project: Project, invalidate?: string | 'all'): ComponentType {
    const { files, entry } = project;

    if (invalidate === 'all') {
      clear();
    } else if (invalidate) {
      invalidateModule(invalidate);
    }

    function load(path: string): Record<string, unknown> {
      const source = files[path];
      if (source === undefined) {
        throw new Error(`Datei nicht gefunden: '${path}'`);
      }

      const cached = moduleCache.get(path);
      if (cached && cached.source === source) return cached.exports;

      clearDependentsOf(path);

      const compiled = transpile(path, source);
      const module: ModuleEntry = { exports: {}, source };
      // Before running it, so a circular import gets the exports so far — as in
      // Node and bundlers — instead of loading the same files over and over.
      moduleCache.set(path, module);

      const requireFn = (request: string): unknown => {
        if (request in registry) return registry[request];
        const resolved = resolve(files, path, request);
        registerDependency(path, resolved);
        return load(resolved);
      };

      try {
        // eslint-disable-next-line no-new-func -- runs YOUR own code on YOUR own instance
        new Function('require', 'module', 'exports', compiled)(
          requireFn,
          module,
          module.exports,
        );
      } catch (err) {
        // Along with whatever already holds its half-finished exports.
        invalidateModule(path);
        throw new Error(`${path}: ${(err as Error).message}`);
      }

      // Static import scan for dependency tracking (covers unused imports too).
      for (const request of extractImports(source)) {
        if (request in registry) continue;
        try {
          registerDependency(path, resolve(files, path, request));
        } catch {
          // unresolved imports surface when the module is actually required
        }
      }

      return module.exports;
    }

    if (!(entry in files)) {
      throw new Error(`Einstiegsdatei "${entry}" existiert nicht.`);
    }

    const exports = load(entry);
    const Component = (exports.default ?? exports) as unknown;
    if (typeof Component !== 'function') {
      throw new Error(
        `Die Einstiegsdatei "${entry}" braucht eine Komponente als \`export default\`.`,
      );
    }
    return Component as ComponentType;
  }

  return { compile, clear };
}

const editor = createCompiler();

/** Compile the project open in the Studio, reusing what did not change. */
export const compileProject = editor.compile;

/** Drop all compile caches of the Studio (e.g. when switching projects). */
export const clearCompileCache = editor.clear;

const savedProjects = new Map<string, { project: Project; component: ComponentType }>();

/**
 * Compile a saved project for display outside the Studio (Lovelace cards).
 * Each project gets modules of its own; while its files stay the same it keeps
 * them, including their state, when a card is mounted again.
 */
export function compileSavedProject(id: string, project: Project): ComponentType {
  const previous = savedProjects.get(id);
  if (previous && sameFiles(previous.project, project)) return previous.component;

  const component = createCompiler().compile(project);
  savedProjects.set(id, { project, component });
  return component;
}
