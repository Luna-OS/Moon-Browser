// Bundles the main process, its worker and the preload scripts with esbuild.
//
// Everything the main process needs (tldts, the extension libraries, …) is
// bundled in, so the packaged app ships only out/ and no node_modules.
import { build } from "esbuild";
import { copyFile, mkdir, readFile, writeFile } from "node:fs/promises";
import { createRequire } from "node:module";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const root = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const require = createRequire(import.meta.url);
const production = process.env.NODE_ENV !== "development";

const common = {
  bundle: true,
  platform: "node",
  format: "cjs",
  target: "node22",
  sourcemap: production ? false : "inline",
  minify: false,
  external: ["electron"],
  logLevel: "info",
  alias: { "@shared": resolve(root, "src/shared") },
  define: { "process.env.NODE_ENV": JSON.stringify(production ? "production" : "development") },
};

/** electron-chrome-web-store only compares an extension's ID; with this it
 * checks the package's signatures, too (src/main/crx-verify.ts). */
let crxChecked = false;
const checkCrx = {
  name: "check-crx",
  setup(b) {
    b.onLoad({ filter: /electron-chrome-web-store[\\/]dist[\\/].*\.m?js$/ }, async ({ path }) => {
      const source = await readFile(path, "utf8");
      const from = "function parseCrx(buffer) {";
      if (source.split(from).length !== 2) return null;
      crxChecked = true;
      const file = JSON.stringify(resolve(root, "src/main/crx-verify.ts"));
      return {
        contents: `import { verifyCrx } from ${file};\n${source.replace(from, `${from}\n  verifyCrx(buffer);`)}`,
        loader: "js",
      };
    });
  },
};

await build({
  ...common,
  entryPoints: {
    "main/index": resolve(root, "src/main/index.ts"),
    "main/adblock-worker": resolve(root, "src/main/adblock-worker.ts"),
  },
  // Libraries bundled from their ES module builds find files next to
  // themselves through import.meta.dirname; in this CommonJS bundle that is
  // __dirname (out/main).
  define: { ...common.define, "import.meta.dirname": "__dirname" },
  outdir: resolve(root, "out"),
  outExtension: { ".js": ".cjs" },
  // koffi's CommonJS build (its ES module build needs import.meta.url). Its
  // native part isn't bundled: the Windows build ships it next to the app
  // (electron-builder.yml, extraResources), where koffi looks for it.
  alias: { ...common.alias, koffi: require.resolve("koffi") },
  external: [...common.external, "@koromix/*"],
  plugins: [checkCrx],
});
if (!crxChecked) throw new Error("electron-chrome-web-store changed; can't add the CRX check");

// Preloads run in sandboxed renderers: CommonJS, only `electron` available.
await build({
  ...common,
  platform: "browser",
  target: "chrome130",
  entryPoints: {
    "preload/ui": resolve(root, "src/preload/ui.ts"),
    "preload/internal": resolve(root, "src/preload/internal.ts"),
    "preload/extension-apis": resolve(root, "src/preload/extension-apis.ts"),
    "preload/web": resolve(root, "src/preload/web.ts"),
    "preload/shield": resolve(root, "src/preload/shield.ts"),
  },
  outdir: resolve(root, "out"),
  outExtension: { ".js": ".cjs" },
});

// The extension libraries look for their preloads next to the bundle that
// uses them (the packaged app has no node_modules). They are CommonJS: said
// here, as the app's own package.json declares ES modules, so that they also
// load where Luma runs with --no-sandbox (only sandboxed preloads
// ignore the module type).
await writeFile(resolve(root, "out/main/package.json"), '{ "type": "commonjs" }\n');
// The reader view's Readability (src/main/reader.ts) runs in pages as it is.
for (const file of ["Readability.js", "Readability-readerable.js"])
  await copyFile(require.resolve(`@mozilla/readability/${file}`), resolve(root, "out/main", file));
await copyFile(
  require.resolve("electron-chrome-web-store/preload"),
  resolve(root, "out/main/chrome-web-store.preload.js"),
);

// The chrome.* API preload of electron-chrome-extensions hands its IPC
// bridge to the page through a global `electron` object and deletes it
// again — but a context-bridge global can't be deleted, so an extension's
// pages and service worker could call the bridge with another extension's
// ID and borrow its permissions. Passed as an argument instead, the bridge
// stays inside the chrome.* functions, which always send their own ID.
// (src/main/extensions.ts registers this copy in place of the original.)
{
  let preload = await readFile(require.resolve("electron-chrome-extensions/preload"), "utf8");
  const patches = [
    ['import_electron2.contextBridge.exposeInMainWorld("electron", electronContext);', ""],
    [
      "function mainWorldScript() {\n      const electron = globalThis.electron || electronContext;",
      "function mainWorldScript(bridge) {\n      const electron = bridge || electronContext;",
    ],
    ["func: mainWorldScript\n", "func: mainWorldScript,\n          args: [electronContext]\n"],
    // Left extensible so src/preload/extension-apis.ts can add the APIs the
    // library lacks (sidePanel, identity, …), whichever preload runs first.
    ["Object.freeze(chrome);", ""],
    // chrome.privacy settings answer (callback and promise) instead of never
    // answering: extensions await them at start-up (NordPass). Luma
    // has no password saving or autofill of its own; nothing is changeable.
    [
      `class ChromeSetting {
        constructor() {
          this.onChange = {
            addListener: () => {
            }
          };
        }
        set() {
        }
        get() {
        }
        clear() {
        }
      }`,
      `class ChromeSetting {
        constructor(value = false) {
          this.value = value;
          this.onChange = { addListener() {}, removeListener() {}, hasListener: () => false };
        }
        get(_details, callback) {
          const result = { value: this.value, levelOfControl: "not_controllable" };
          if (typeof callback === "function") callback(result);
          return Promise.resolve(result);
        }
        set(_details, callback) {
          if (typeof callback === "function") callback();
          return Promise.resolve();
        }
        clear(_details, callback) {
          if (typeof callback === "function") callback();
          return Promise.resolve();
        }
      }`,
    ],
    // chrome.downloads: the library's stand-ins do nothing; the ones
    // src/preload/extension-apis.ts adds really download, whichever preload
    // runs first.
    [
      'download: invokeExtension2("downloads.download", { noop: true }),',
      'download: base?.download ?? invokeExtension2("downloads.download", { noop: true }),',
    ],
    [
      'search: invokeExtension2("downloads.search", { noop: true }),',
      'search: base?.search ?? invokeExtension2("downloads.search", { noop: true }),',
    ],
    [
      'onChanged: new ExtensionEvent("downloads.onChanged"),',
      'onChanged: base?.onChanged ?? new ExtensionEvent("downloads.onChanged"),',
    ],
    // Native messaging: Luma's own (src/main/native-messaging.ts)
    // reads the hosts' messages in pieces, handles any text and .bat hosts,
    // and answers when a host is missing; it wins over the library's.
    [
      'sendNativeMessage: invokeExtension2("runtime.sendNativeMessage")\n',
      'sendNativeMessage: invokeExtension2("runtime.sendNativeMessage"),\n              ...(base?.connectNative?.moonNative ? { connectNative: base.connectNative, sendNativeMessage: base.sendNativeMessage } : {})\n',
    ],
    // chrome.permissions: Luma's own asks once and keeps the answer
    // (src/main/extensions.ts); it wins over the library's.
    [
      `contains: invokeExtension2("permissions.contains"),
              getAll: invokeExtension2("permissions.getAll"),
              remove: invokeExtension2("permissions.remove"),
              request: invokeExtension2("permissions.request"),
              onAdded: new ExtensionEvent("permissions.onAdded"),
              onRemoved: new ExtensionEvent("permissions.onRemoved")`,
      `...(base?.request?.moonPermissions ? {} : {
                contains: invokeExtension2("permissions.contains"),
                getAll: invokeExtension2("permissions.getAll"),
                remove: invokeExtension2("permissions.remove"),
                request: invokeExtension2("permissions.request"),
                onAdded: new ExtensionEvent("permissions.onAdded"),
                onRemoved: new ExtensionEvent("permissions.onRemoved")
              })`,
    ],
    // chrome.commands: Luma's own keys run them (src/shared/extension-keys.ts).
    [
      `getAll: invokeExtension2("commands.getAll"),
              onCommand: new ExtensionEvent("commands.onCommand")`,
      `...(base?.getAll?.moonCommands ? {} : {
                getAll: invokeExtension2("commands.getAll"),
                onCommand: new ExtensionEvent("commands.onCommand")
              })`,
    ],
    [
      "webRTCIPHandlingPolicy: new ChromeSetting()",
      'webRTCIPHandlingPolicy: new ChromeSetting("default_public_interface_only")',
    ],
  ];
  for (const [from, to] of patches) {
    if (preload.split(from).length !== 2)
      throw new Error(`electron-chrome-extensions preload changed; can't patch: ${from}`);
    preload = preload.replace(from, to);
  }
  await writeFile(resolve(root, "out/main/chrome-extension-api.preload.js"), preload);
}
