/**
 * Luma Shield's engine: Brave's adblock-rust, built from native/shield as a
 * Node-API module (out/native/shield.node; unpacked from the app archive in
 * the packaged app). Loaded by the main process and the filter-list worker.
 */
import { join } from "node:path";

export interface ShieldMatch {
  block: boolean;
  /** A data: URL to load instead ($redirect rules). */
  redirect?: string;
  /** The matching rule, as written in its list. */
  rule?: string;
  exception?: string;
  important: boolean;
}

export interface ShieldCosmetics {
  hideSelectors: string[];
  exceptions: string[];
  script: string;
  generichide: boolean;
}

export interface ShieldEngine {
  serialize(): Buffer;
  useResources(json: string): number;
  /** `type` is Electron's resource type (mainFrame, script, xhr, …). */
  check(url: string, sourceUrl: string, type: string): ShieldMatch;
  csp(url: string, sourceUrl: string, type: string): string | null;
  cosmetics(url: string): ShieldCosmetics;
  hiddenSelectors(classes: string[], ids: string[], exceptions: string[]): string[];
}

export interface ShieldModule {
  Engine: {
    parse(lists: { text: string; trusted: boolean }[]): ShieldEngine;
    deserialize(data: Uint8Array): ShieldEngine;
  };
  /** uBlock Origin's resources (the Ghostery mirror's resources.json) in the engine's format. */
  convertResources(uboJson: string): string;
}

let loaded: ShieldModule | null = null;

export function shieldNative(): ShieldModule {
  if (loaded) return loaded;
  // out/main/*.cjs → out/native; the unit tests run from the sources.
  const candidates = [
    join(__dirname, "..", "native", "shield.node"),
    join(process.cwd(), "out", "native", "shield.node"),
  ];
  let lastError: unknown = null;
  for (const file of candidates) {
    try {
      const mod = { exports: {} as ShieldModule };
      process.dlopen(mod, file);
      loaded = mod.exports;
      return loaded;
    } catch (err) {
      lastError = err;
    }
  }
  throw new Error(`Luma Shield's engine could not be loaded: ${String(lastError)}`);
}
