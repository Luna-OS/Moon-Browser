/**
 * Keyboard shortcuts of extensions (chrome.commands): which keys an
 * extension suggests in its manifest, which it gets, and which key press
 * they stand for. Pure, so it can be tested per platform.
 *
 * A shortcut is written as in a manifest: "Ctrl+Shift+Y", with "Command" and
 * "MacCtrl" on macOS. Luma's own shortcuts come first; what is left goes to
 * the keys people chose, then to those the extensions suggest.
 */
import { shortcutFor, type KeyInput } from "./shortcuts";

export interface ExtensionCommand {
  /** "_execute_action" presses the extension's toolbar button. */
  name: string;
  description: string;
  /** Suggested for this platform, written as below; "" for none. */
  suggested: string;
}

/** Commands that press the toolbar button instead of raising onCommand. */
export const ACTION_COMMANDS = new Set([
  "_execute_action",
  "_execute_browser_action",
  "_execute_page_action",
]);

/** Chrome gives an extension at most four of the keys it suggests. */
const MAX_SUGGESTED = 4;
const MAX_COMMANDS = 100;

/** The keys with a name, and what `KeyboardEvent.key` calls them. */
const NAMED: Record<string, string> = {
  Comma: ",",
  Period: ".",
  Home: "Home",
  End: "End",
  PageUp: "PageUp",
  PageDown: "PageDown",
  Space: " ",
  Insert: "Insert",
  Delete: "Delete",
  Up: "ArrowUp",
  Down: "ArrowDown",
  Left: "ArrowLeft",
  Right: "ArrowRight",
};
const SYMBOLS: Record<string, string> = {
  Comma: ",",
  Period: ".",
  Up: "↑",
  Down: "↓",
  Left: "←",
  Right: "→",
};

/** Copy, paste, undo and the like: no extension may take these over. */
const EDITING = new Set(["A", "C", "V", "X", "Y", "Z"]);
/** What the system does with Cmd on macOS: hide and minimize. */
const MAC_SYSTEM = new Set(["H", "M"]);

interface Keys {
  control: boolean;
  meta: boolean;
  alt: boolean;
  shift: boolean;
  key: string;
}

function parse(text: string, platform: string): Keys | null {
  const mac = platform === "darwin";
  const keys: Keys = { control: false, meta: false, alt: false, shift: false, key: "" };
  for (const part of text.split("+").map((p) => p.trim())) {
    if (keys.key) return null; // something after the key
    if (part === "Ctrl") keys[mac ? "meta" : "control"] = true;
    else if (part === "Command" && mac) keys.meta = true;
    else if (part === "MacCtrl" && mac) keys.control = true;
    else if (part === "Alt" || (part === "Option" && mac)) keys.alt = true;
    else if (part === "Shift") keys.shift = true;
    else if (/^[A-Z0-9]$/.test(part) || Object.hasOwn(NAMED, part)) keys.key = part;
    else return null;
  }
  if (!keys.key || !(keys.control || keys.meta || keys.alt)) return null;
  // Ctrl+Alt is AltGr on many keyboards: it types characters.
  if (!mac && keys.control && keys.alt) return null;
  return keys;
}

function write(keys: Keys, platform: string): string {
  const mac = platform === "darwin";
  return [
    keys.meta && "Command",
    keys.control && (mac ? "MacCtrl" : "Ctrl"),
    keys.alt && "Alt",
    keys.shift && "Shift",
    keys.key,
  ]
    .filter(Boolean)
    .join("+");
}

/** A shortcut in the one way Luma writes it, or "" if it can't be one. */
export function normalizeKeys(text: unknown, platform: string): string {
  const keys = typeof text === "string" && text.length <= 64 ? parse(text, platform) : null;
  return keys ? write(keys, platform) : "";
}

/** The key's name for a key press, or null for one that can't be used. */
function keyOf(input: Pick<KeyInput, "key" | "code">): string | null {
  // By what it types, so it is the key people see — or, where a modifier
  // or another alphabet changes that, by its place.
  if (/^[a-z0-9]$/i.test(input.key)) return input.key.toUpperCase();
  for (const [name, key] of Object.entries(NAMED)) if (key === input.key) return name;
  const place = /^(?:Key|Digit)([A-Z0-9])$/.exec(input.code ?? "");
  if (place) return place[1];
  return Object.hasOwn(NAMED, input.code ?? "") ? (input.code ?? null) : null;
}

/** The shortcut a key press stands for, or "" if it can't be one. */
export function keysOf(input: Omit<KeyInput, "type">, platform: string): string {
  const key = keyOf(input);
  if (!key) return "";
  const { control, meta, alt, shift } = input;
  if (meta && platform !== "darwin") return "";
  return normalizeKeys(write({ control, meta, alt, shift, key }, platform), platform);
}

/** Whether Luma or the system needs these keys itself. */
export function isReserved(shortcut: string, platform: string): boolean {
  const keys = parse(shortcut, platform);
  if (!keys) return true;
  const mac = platform === "darwin";
  const { control, meta, alt, shift, key } = keys;
  const main = mac ? meta && !control : control;
  if (main && !alt && EDITING.has(key) && (!shift || key === "Z")) return true;
  if (main && !shift && mac && MAC_SYSTEM.has(key)) return true;
  const press: KeyInput = {
    type: "keyDown",
    key: NAMED[key] ?? (shift ? key : key.toLowerCase()),
    code: /^[A-Z]$/.test(key) ? `Key${key}` : /^[0-9]$/.test(key) ? `Digit${key}` : key,
    control,
    meta,
    alt,
    shift,
  };
  return shortcutFor(press, platform) !== null;
}

/** "Ctrl+Shift+Y" as people read it: with signs on macOS, as Chrome writes it. */
export function keysLabel(shortcut: string, platform: string): string {
  const keys = parse(shortcut, platform);
  if (!keys) return "";
  if (platform !== "darwin") return shortcut;
  return [
    keys.control && "⌃",
    keys.alt && "⌥",
    keys.shift && "⇧",
    keys.meta && "⌘",
    SYMBOLS[keys.key] ?? keys.key,
  ]
    .filter(Boolean)
    .join("");
}

/** The commands an extension's manifest declares. */
export function extensionCommands(
  manifest: { commands?: unknown },
  platform: string,
): ExtensionCommand[] {
  const { commands } = manifest;
  if (!commands || typeof commands !== "object" || Array.isArray(commands)) return [];
  const own = platform === "darwin" ? "mac" : platform === "win32" ? "windows" : "linux";
  const out: ExtensionCommand[] = [];
  for (const [name, raw] of Object.entries(commands).slice(0, MAX_COMMANDS)) {
    if (!name || name.length > 128) continue;
    const details = (raw && typeof raw === "object" ? raw : {}) as {
      description?: unknown;
      suggested_key?: unknown;
    };
    const key = details.suggested_key;
    const suggested =
      key && typeof key === "object"
        ? ((key as Record<string, unknown>)[own] ?? (key as Record<string, unknown>).default)
        : key;
    out.push({
      name,
      description: typeof details.description === "string" ? details.description : "",
      suggested: normalizeKeys(suggested, platform),
    });
  }
  return out;
}

export interface KeyOwner {
  id: string;
  name: string;
}

/**
 * Which extension's command each shortcut runs. What people chose counts
 * first (an empty choice: none, thank you), then the extensions' own
 * suggestions, in the order given. Luma's shortcuts are never given away.
 */
export function assignKeys(
  extensions: readonly { id: string; commands: readonly ExtensionCommand[] }[],
  chosen: Readonly<Record<string, Readonly<Record<string, string>>>>,
  platform: string,
): Map<string, KeyOwner> {
  const out = new Map<string, KeyOwner>();
  const give = (keys: string, id: string, name: string) => {
    if (!keys || out.has(keys) || isReserved(keys, platform)) return false;
    out.set(keys, { id, name });
    return true;
  };
  const choice = (id: string, name: string) =>
    Object.hasOwn(chosen, id) && Object.hasOwn(chosen[id], name) ? chosen[id][name] : undefined;
  for (const { id, commands } of extensions)
    for (const { name } of commands) give(normalizeKeys(choice(id, name), platform), id, name);
  for (const { id, commands } of extensions) {
    let given = 0;
    for (const { name, suggested } of commands) {
      if (given >= MAX_SUGGESTED) break;
      if (choice(id, name) === undefined && give(suggested, id, name)) given++;
    }
  }
  return out;
}
