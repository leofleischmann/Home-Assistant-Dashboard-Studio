export type PackageSpec = { name: string; version: string };

export const PACKAGES_FILE: string;
export const EXTERNALS: string[];
export const SHIMMABLE: string[];

export class PackageManifestError extends Error {}

export function parsePackages(source: string | undefined): PackageSpec[];
export function cdnUrl(spec: PackageSpec): string;
export function importBase(url: string): string;
export function vendorFileName(spec: PackageSpec): string;
export function stubTarget(code: string): string | null;
export function rewriteImports(
  code: string,
  options: {
    /** Source URL the file came from; relative specifiers resolve against it. */
    baseUrl?: string;
    resolveBare: (specifier: string) => string | null;
  },
): { code: string; unresolved: string[] };
export function shimSource(
  moduleObject: Record<string, unknown>,
  globalName: string,
): string;
