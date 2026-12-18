/**
 * Native menus and system dialogs in the interface's language. Their texts
 * are written in English where they are built; Menu.buildFromTemplate and
 * the dialog calls translate them on the way through (src/shared/i18n),
 * the same way the window's and the pages' texts are translated as they
 * render (src/renderer/theme/translate.ts).
 */
import { dialog, Menu, MenuItem, type MenuItemConstructorOptions } from "electron";
import { currentLanguage, dictionary, translateText } from "@shared/i18n";

/** Menu items whose label is the user's or a website's text. */
const verbatim = new WeakSet<object>();

/** Leaves the item's label as it is: a word, a group's or an extension's name. */
export function asIs<T extends MenuItemConstructorOptions>(item: T): T {
  verbatim.add(item);
  return item;
}

const tr = (text: string | undefined): string | undefined =>
  text === undefined ? text : translateText(dictionary(currentLanguage()), text);

function localizeItem(item: MenuItemConstructorOptions): MenuItemConstructorOptions {
  const out: MenuItemConstructorOptions = { ...item };
  if (!verbatim.has(item)) {
    out.label = tr(item.label);
    out.sublabel = tr(item.sublabel);
    out.toolTip = tr(item.toolTip);
  }
  if (Array.isArray(item.submenu)) out.submenu = item.submenu.map(localizeItem);
  return out;
}

const TEXT_FIELDS = [
  "title",
  "message",
  "detail",
  "buttonLabel",
  "checkboxLabel",
  "nameFieldLabel",
];

function localizeOptions(arg: unknown): unknown {
  // Only the options: the window before them is left as it is.
  if (!arg || typeof arg !== "object" || Object.getPrototypeOf(arg) !== Object.prototype)
    return arg;
  const out: Record<string, unknown> = { ...(arg as Record<string, unknown>) };
  for (const key of TEXT_FIELDS) if (typeof out[key] === "string") out[key] = tr(out[key]);
  if (Array.isArray(out.buttons))
    out.buttons = (out.buttons as unknown[]).map((b) => (typeof b === "string" ? tr(b) : b));
  return out;
}

let installed = false;

/** Translates every menu and system dialog from now on, into the current language. */
export function localizeNativeUi(): void {
  if (installed) return;
  installed = true;
  const build = Menu.buildFromTemplate.bind(Menu);
  Menu.buildFromTemplate = (template) =>
    build(
      template.map((item) =>
        item instanceof MenuItem ? item : localizeItem(item as MenuItemConstructorOptions),
      ),
    );
  for (const name of [
    "showOpenDialog",
    "showSaveDialog",
    "showMessageBox",
    "showOpenDialogSync",
    "showSaveDialogSync",
    "showMessageBoxSync",
  ] as const) {
    const original = (dialog[name] as (...args: unknown[]) => unknown).bind(dialog);
    (dialog as unknown as Record<string, unknown>)[name] = (...args: unknown[]) =>
      original(...args.map(localizeOptions));
  }
}
