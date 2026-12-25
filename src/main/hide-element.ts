/**
 * "Hide this part of the page…": the picker that marks a part of a page, and
 * what was hidden on each site. The picker runs in a world of its own on the
 * page and only ever answers with a CSS selector; the style it leads to is
 * Luma's (shared/hidden-elements.ts). It belongs to the site: it works with
 * Luma Shield off, and on every page of the site from then on, until Luma
 * Shield's panel shows the parts again.
 */
import { MAX_HIDDEN_PER_SITE, safeSelector, type HiddenElementsMap } from "@shared/hidden-elements";
import { PICKER_SCRIPT } from "./element-picker";
import type { JsonStore } from "./store";

/** The isolated world the picker runs in. */
export const PICKER_WORLD = 1082;

export interface PickerTexts {
  hint: string;
  larger: string;
  smaller: string;
  hide: string;
  cancel: string;
}

/**
 * Runs the picker, starting at `at` (page pixels) or waiting for a choice.
 * Resolves to a selector, "" where the chosen part can't be described, and
 * null when it was cancelled.
 */
export function pickerScript(texts: PickerTexts, at: { x: number; y: number } | null): string {
  return `(${PICKER_SCRIPT})(${JSON.stringify(texts)}, ${JSON.stringify(at)})`;
}

/** What is hidden on each site: saved, or only as long as the private windows are open. */
export class HiddenElements {
  private readonly inPrivate = new Map<string, string[]>();

  constructor(private readonly store: JsonStore<HiddenElementsMap>) {}

  list(site: string, isPrivate: boolean): string[] {
    const saved = Object.hasOwn(this.store.get(), site) ? this.store.get()[site] : [];
    return isPrivate ? [...saved, ...(this.inPrivate.get(site) ?? [])] : saved;
  }

  /** False when `selector` isn't one. */
  add(site: string, value: unknown, isPrivate: boolean): boolean {
    const selector = safeSelector(value);
    if (!selector) return false;
    if (this.list(site, isPrivate).includes(selector)) return true;
    if (isPrivate) this.inPrivate.set(site, [...(this.inPrivate.get(site) ?? []), selector]);
    else {
      const all = this.store.get();
      all[site] = [...this.list(site, false), selector].slice(-MAX_HIDDEN_PER_SITE);
      this.store.changed();
    }
    return true;
  }

  /** Shows everything on the site again. */
  clear(site: string, isPrivate: boolean): void {
    if (isPrivate) this.inPrivate.delete(site);
    if (!Object.hasOwn(this.store.get(), site)) return;
    delete this.store.get()[site];
    this.store.changed();
  }

  /** The last private window closed. */
  forgetPrivate(): void {
    this.inPrivate.clear();
  }
}
