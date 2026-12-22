/**
 * Chrome extension APIs that neither Electron nor electron-chrome-extensions
 * provide: chrome.sidePanel, chrome.identity, chrome.tabGroups, chrome.search,
 * chrome.debugger, chrome.proxy, chrome.downloads, tabs.captureVisibleTab,
 * native messaging, the rules of chrome.declarativeNetRequest, the events
 * runtime.onInstalled and onStartup, chrome.permissions that keeps its
 * answers, and copying and pasting with the clipboard permissions (see
 * src/shared/clipboard-commands.ts). Without them, an extension whose
 * service worker calls one at start-up (Claude's side panel and tab groups,
 * logins through identity.launchWebAuthFlow) crashes before it does anything.
 *
 * Runs in every frame and service worker of the browsing session, but only
 * acts in extensions' own pages and workers. The main process takes the
 * extension's ID from the caller's origin, never from the message.
 */
import { contextBridge, ipcRenderer } from "electron";
import { clipboardCommands, declaresClipboard } from "../shared/clipboard-commands";

const CALL = "moon-ext:call";
const EVENT = "moon-ext:event";
const SUBSCRIBE = "moon-ext:subscribe";
const CLIPBOARD = "moon-ext:clipboard";

function inExtension(): boolean {
  if (process.type === "service-worker") {
    const href = contextBridge.executeInMainWorld({
      func: () => String(globalThis.location?.href ?? ""),
    }) as string;
    return href.startsWith("chrome-extension://");
  }
  return globalThis.location?.href.startsWith("chrome-extension://") ?? false;
}

/** Runs in the extension's own world: no access to anything outside `bridge`. */
function install(bridge: {
  call: (name: string, ...args: unknown[]) => Promise<unknown>;
  on: (name: string, listener: (...args: unknown[]) => void) => void;
  /** Whether the main process answers navigator.credentials (Windows). */
  webauthn: boolean;
}): void {
  const chrome = (globalThis as { chrome?: Record<string, unknown> }).chrome;
  const runtime = chrome?.runtime as { id?: string; getManifest?: () => unknown } | undefined;
  if (!chrome || !runtime?.id) return;

  // Chromium also offers the APIs as `browser` (as Firefox does), but as a
  // separate object holding only Electron's own APIs: an extension that
  // prefers `browser` (NordPass) would miss everything added to `chrome`
  // — contextMenus, windows, privacy, … — and fail to start. In Chrome both
  // name the same object; here too.
  if ((globalThis as { browser?: unknown }).browser !== chrome) {
    try {
      Object.defineProperty(globalThis, "browser", {
        value: chrome,
        writable: true,
        enumerable: true,
        configurable: true,
      });
    } catch {
      (globalThis as { browser?: unknown }).browser = chrome;
    }
  }
  // navigator.credentials (WebAuthn): Electron refuses it in extension
  // pages, which Chrome allows — NordPass sets up its biometric unlock with
  // it. On Windows the main process answers it through the system's WebAuthn
  // API (Windows Hello); the page gets real PublicKeyCredential objects.
  const credentials = globalThis.navigator?.credentials as CredentialsContainer | undefined;
  if (bridge.webauthn && credentials && typeof PublicKeyCredential === "function") {
    type Json = Record<string, unknown>;
    const b64 = (value: unknown, what: string): string => {
      let bytes: Uint8Array;
      if (value instanceof ArrayBuffer) bytes = new Uint8Array(value);
      else if (ArrayBuffer.isView(value))
        bytes = new Uint8Array(value.buffer, value.byteOffset, value.byteLength);
      else throw new TypeError(`${what} must be an ArrayBuffer or ArrayBufferView`);
      let binary = "";
      for (const b of bytes) binary += String.fromCharCode(b);
      return btoa(binary).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
    };
    const buffer = (value: string): ArrayBuffer => {
      const b64std = value.replace(/-/g, "+").replace(/_/g, "/");
      const binary = atob(b64std + "===".slice((b64std.length + 3) % 4));
      const bytes = new Uint8Array(binary.length);
      for (let i = 0; i < binary.length; i++) bytes[i] = binary.charCodeAt(i);
      return bytes.buffer;
    };
    const descriptors = (list: unknown, what: string) =>
      Array.isArray(list)
        ? list.map((d: Json) => ({
            type: d.type,
            id: b64(d.id, `${what}.id`),
            transports: d.transports,
          }))
        : undefined;
    // Only which extensions and hints were asked for (for the diagnosis on
    // moon://extensions); Windows is asked without them, as before.
    const extensionNames = (v: unknown) =>
      v && typeof v === "object"
        ? Object.fromEntries(Object.keys(v).map((k) => [k, true]))
        : undefined;
    const hints = (v: unknown) =>
      Array.isArray(v) ? v.filter((h): h is string => typeof h === "string") : undefined;
    const creationJson = (pk: Json) => {
      const rp = (pk.rp ?? {}) as Json;
      const user = (pk.user ?? {}) as Json;
      const sel = pk.authenticatorSelection as Json | undefined;
      return {
        rp: { id: rp.id, name: rp.name },
        user: { id: b64(user.id, "user.id"), name: user.name, displayName: user.displayName },
        challenge: b64(pk.challenge, "challenge"),
        pubKeyCredParams: Array.isArray(pk.pubKeyCredParams)
          ? pk.pubKeyCredParams.map((p: Json) => ({ type: p.type, alg: p.alg }))
          : undefined,
        timeout: pk.timeout,
        excludeCredentials: descriptors(pk.excludeCredentials, "excludeCredentials"),
        authenticatorSelection: sel && {
          authenticatorAttachment: sel.authenticatorAttachment,
          residentKey: sel.residentKey,
          requireResidentKey: sel.requireResidentKey,
          userVerification: sel.userVerification,
        },
        attestation: pk.attestation,
        extensions: extensionNames(pk.extensions),
        hints: hints(pk.hints),
      };
    };
    const requestJson = (pk: Json) => ({
      rpId: pk.rpId,
      challenge: b64(pk.challenge, "challenge"),
      timeout: pk.timeout,
      allowCredentials: descriptors(pk.allowCredentials, "allowCredentials"),
      userVerification: pk.userVerification,
      extensions: extensionNames(pk.extensions),
      hints: hints(pk.hints),
    });
    /** Plain values as the object's own, read-only properties. */
    const own = (target: object, props: Json) => {
      for (const [key, value] of Object.entries(props))
        Object.defineProperty(target, key, { value, enumerable: true });
      return target;
    };
    /** credProps, for the sites that ask whether a passkey was made. */
    const extensionResults = (c: Json) => (c.residentKey ? { credProps: { rk: true } } : {});
    const credentialFrom = (kind: "create" | "get", c: Json) => {
      const response =
        kind === "create"
          ? own(Object.create(AuthenticatorAttestationResponse.prototype) as object, {
              clientDataJSON: buffer(c.clientDataJSON as string),
              attestationObject: buffer(c.attestationObject as string),
              getTransports: () => [...(c.transports as string[])],
              getAuthenticatorData: () => buffer(c.authenticatorData as string),
              getPublicKey: () => (c.publicKey ? buffer(c.publicKey as string) : null),
              getPublicKeyAlgorithm: () => c.publicKeyAlgorithm,
            })
          : own(Object.create(AuthenticatorAssertionResponse.prototype) as object, {
              clientDataJSON: buffer(c.clientDataJSON as string),
              authenticatorData: buffer(c.authenticatorData as string),
              signature: buffer(c.signature as string),
              userHandle: c.userHandle ? buffer(c.userHandle as string) : null,
            });
      const attachment = (c.attachment as string | undefined) ?? "platform";
      return own(Object.create(PublicKeyCredential.prototype) as object, {
        id: c.id,
        rawId: buffer(c.id as string),
        type: "public-key",
        authenticatorAttachment: attachment,
        response,
        getClientExtensionResults: () => extensionResults(c),
        toJSON: () => ({
          id: c.id,
          rawId: c.id,
          type: "public-key",
          authenticatorAttachment: attachment,
          response:
            kind === "create"
              ? {
                  clientDataJSON: c.clientDataJSON,
                  attestationObject: c.attestationObject,
                  authenticatorData: c.authenticatorData,
                  transports: c.transports,
                  publicKeyAlgorithm: c.publicKeyAlgorithm,
                  ...(c.publicKey ? { publicKey: c.publicKey } : {}),
                }
              : {
                  clientDataJSON: c.clientDataJSON,
                  authenticatorData: c.authenticatorData,
                  signature: c.signature,
                  userHandle: c.userHandle,
                },
          clientExtensionResults: extensionResults(c),
        }),
      });
    };
    let requests = 0;
    const run = async (
      kind: "create" | "get",
      options: CredentialCreationOptions | CredentialRequestOptions,
    ) => {
      const pk = options.publicKey as unknown as Json;
      const payload = kind === "create" ? creationJson(pk) : requestJson(pk);
      const signal = options.signal;
      const aborted = () =>
        signal?.reason instanceof Error
          ? signal.reason
          : new DOMException("The operation was aborted.", "AbortError");
      if (signal?.aborted) throw aborted();
      const requestId = `${Date.now()}-${++requests}`;
      const onAbort = () => void bridge.call("webauthn.cancel", requestId);
      signal?.addEventListener("abort", onAbort, { once: true });
      try {
        const reply = (await bridge.call(`webauthn.${kind}`, requestId, payload)) as Json;
        if (signal?.aborted) throw aborted();
        if (!reply.ok) {
          const message = String(reply.message);
          throw reply.name === "TypeError"
            ? new TypeError(message)
            : new DOMException(message, String(reply.name));
        }
        return credentialFrom(kind, reply.credential as Json);
      } finally {
        signal?.removeEventListener("abort", onAbort);
      }
    };
    const nativeCreate = credentials.create.bind(credentials);
    const nativeGet = credentials.get.bind(credentials);
    Object.defineProperty(credentials, "create", {
      value: function create(options?: CredentialCreationOptions) {
        return options?.publicKey ? run("create", options) : nativeCreate(options);
      },
      writable: true,
      configurable: true,
    });
    Object.defineProperty(credentials, "get", {
      value: function get(options?: CredentialRequestOptions) {
        return options?.publicKey ? run("get", options) : nativeGet(options);
      },
      writable: true,
      configurable: true,
    });
    Object.defineProperty(PublicKeyCredential, "isUserVerifyingPlatformAuthenticatorAvailable", {
      value: function isUserVerifyingPlatformAuthenticatorAvailable() {
        return bridge.call("webauthn.isAvailable").then(Boolean, () => false);
      },
      writable: true,
      configurable: true,
    });
  }

  const id = runtime.id;
  const manifest = (runtime.getManifest?.() ?? {}) as { permissions?: unknown };
  const permissions = Array.isArray(manifest.permissions) ? manifest.permissions : [];
  const has = (p: string) => permissions.includes(p);

  // Chrome's calling convention: a promise, or a callback as the last argument.
  const fn =
    (name: string) =>
    (...args: unknown[]): unknown => {
      const last = args[args.length - 1];
      const callback = typeof last === "function" ? (args.pop() as (v?: unknown) => void) : null;
      const result = bridge.call(name, ...args);
      if (!callback) return result;
      result.then(
        (v) => callback(v),
        (err: unknown) => {
          console.error(`chrome.${name}:`, err);
          callback();
        },
      );
      return undefined;
    };
  const rejecting = (message: string) => () => Promise.reject(new Error(message));
  const event = (name: string) => {
    const listeners = new Set<(...a: unknown[]) => void>();
    let subscribed = false;
    const dispatch = (...a: unknown[]) => {
      for (const l of listeners) {
        try {
          l(...a);
        } catch (err) {
          console.error(err);
        }
      }
    };
    return {
      addListener(l: (...a: unknown[]) => void) {
        listeners.add(l);
        if (!subscribed) {
          subscribed = true;
          bridge.on(name, dispatch);
        }
      },
      removeListener(l: (...a: unknown[]) => void) {
        listeners.delete(l);
      },
      hasListener(l: (...a: unknown[]) => void) {
        return listeners.has(l);
      },
      hasListeners() {
        return listeners.size > 0;
      },
    };
  };
  const define = (name: string, value: unknown) => {
    if (chrome[name] !== undefined) return;
    try {
      Object.defineProperty(chrome, name, { value, enumerable: true, configurable: true });
    } catch {
      // chrome is frozen: nothing to add to
    }
  };

  if (has("sidePanel")) {
    define("sidePanel", {
      setPanelBehavior: fn("sidePanel.setPanelBehavior"),
      getPanelBehavior: fn("sidePanel.getPanelBehavior"),
      setOptions: fn("sidePanel.setOptions"),
      getOptions: fn("sidePanel.getOptions"),
      open: fn("sidePanel.open"),
      close: fn("sidePanel.close"),
      getLayout: () => Promise.resolve({ side: "right" }),
      onOpened: event("sidePanel.onOpened"),
      onClosed: event("sidePanel.onClosed"),
      Side: { LEFT: "left", RIGHT: "right" },
    });
  }

  if (has("identity")) {
    define("identity", {
      getRedirectURL: (path = "") =>
        `https://${id}.chromiumapp.org/${String(path).replace(/^\/+/, "")}`,
      launchWebAuthFlow: fn("identity.launchWebAuthFlow"),
      getAuthToken: rejecting("Signing in with a Google account isn't available in Luma."),
      getProfileUserInfo: () => Promise.resolve({ email: "", id: "" }),
      getAccounts: () => Promise.resolve([]),
      removeCachedAuthToken: () => Promise.resolve(),
      clearAllCachedAuthTokens: () => Promise.resolve(),
      onSignInChanged: event("identity.onSignInChanged"),
      AccountStatus: { SYNC: "SYNC", ANY: "ANY" },
    });
  }

  if (has("tabGroups")) {
    define("tabGroups", {
      TAB_GROUP_ID_NONE: -1,
      Color: {
        GREY: "grey",
        BLUE: "blue",
        RED: "red",
        YELLOW: "yellow",
        GREEN: "green",
        PINK: "pink",
        PURPLE: "purple",
        CYAN: "cyan",
        ORANGE: "orange",
      },
      query: fn("tabGroups.query"),
      get: fn("tabGroups.get"),
      update: fn("tabGroups.update"),
      move: fn("tabGroups.move"),
      onCreated: event("tabGroups.onCreated"),
      onUpdated: event("tabGroups.onUpdated"),
      onRemoved: event("tabGroups.onRemoved"),
      onMoved: event("tabGroups.onMoved"),
    });
  }

  // chrome.tabs.group/ungroup (no permission needed, as in Chrome).
  const tabs = chrome.tabs as Record<string, unknown> | undefined;
  if (tabs && !tabs.group) {
    try {
      tabs.group = fn("tabs.group");
      tabs.ungroup = fn("tabs.ungroup");
    } catch {
      // chrome.tabs is frozen
    }
  }
  // chrome.tabs.captureVisibleTab (screenshots: Claude sees the page with it).
  if (tabs && !tabs.captureVisibleTab) {
    try {
      tabs.captureVisibleTab = fn("tabs.captureVisibleTab");
    } catch {
      // chrome.tabs is frozen
    }
  }

  // chrome.downloads: electron-chrome-extensions only has stand-ins that do
  // nothing; downloading, finding and following one's own downloads work.
  if (has("downloads")) {
    const ours = {
      download: fn("downloads.download"),
      search: fn("downloads.search"),
      onChanged: event("downloads.onChanged"),
    };
    const existing = chrome.downloads as Record<string, unknown> | undefined;
    try {
      if (existing) Object.assign(existing, ours);
      else define("downloads", ours);
    } catch {
      // chrome.downloads is frozen
    }
  }

  // chrome.commands: electron-chrome-extensions names the commands, but no
  // key runs them. Luma's do (src/shared/extension-keys.ts).
  if ((manifest as { commands?: unknown }).commands) {
    define("commands", {
      // The mark keeps the library from putting its own in their place.
      getAll: Object.assign(fn("commands.getAll"), { moonCommands: true }),
      onCommand: event("commands.onCommand"),
    });
  }

  // chrome.runtime.connectNative / sendNativeMessage: talking to apps on the
  // computer (Claude Desktop, Claude Code), the hosts registered for Chrome.
  // Chromium's own versions exist with the permission, but go nowhere in
  // Electron (their calls never answer), so these replace them.
  const runtimeObj = chrome.runtime as Record<string, unknown>;
  if (has("nativeMessaging")) {
    type Listener = (...a: unknown[]) => void;
    const localEvent = () => {
      const listeners = new Set<Listener>();
      return {
        listeners,
        api: {
          addListener: (l: Listener) => void listeners.add(l),
          removeListener: (l: Listener) => void listeners.delete(l),
          hasListener: (l: Listener) => listeners.has(l),
          hasListeners: () => listeners.size > 0,
        },
      };
    };
    const ports = new Map<string, { message: Listener; end: (error?: string) => void }>();
    /** Calls `run` with chrome.runtime.lastError set to `error`, as Chrome does. */
    const withLastError = (error: string | undefined, run: () => void) => {
      // electron-chrome-extensions may have put its own copy of chrome.runtime in place.
      const runtimeObj = chrome.runtime as Record<string, unknown>;
      const before = Object.getOwnPropertyDescriptor(runtimeObj, "lastError");
      let set = false;
      if (error) {
        try {
          Object.defineProperty(runtimeObj, "lastError", {
            value: { message: error },
            configurable: true,
          });
          set = true;
        } catch {
          // lastError can't be set here
        }
      }
      try {
        run();
      } finally {
        if (set) {
          try {
            if (before) Object.defineProperty(runtimeObj, "lastError", before);
            else delete runtimeObj.lastError;
          } catch {
            // leave it
          }
        }
      }
    };
    bridge.on("native.message", (portId, message) => ports.get(String(portId))?.message(message));
    bridge.on("native.disconnect", (portId, error) =>
      ports.get(String(portId))?.end(typeof error === "string" ? error : undefined),
    );
    let count = 0;
    const connectNative = (application: unknown) => {
      const portId = `${Date.now().toString(36)}-${++count}-${Math.random().toString(36).slice(2)}`;
      const onMessage = localEvent();
      const onDisconnect = localEvent();
      let connected = true;
      const port = {
        name: String(application),
        onMessage: onMessage.api,
        onDisconnect: onDisconnect.api,
        postMessage(message: unknown) {
          if (!connected) throw new Error("Attempting to use a disconnected port object");
          void bridge.call("native.post", portId, message).catch(() => undefined);
        },
        disconnect() {
          if (!connected) return;
          connected = false;
          ports.delete(portId);
          void bridge.call("native.disconnect", portId).catch(() => undefined);
        },
      };
      const end = (error?: string) => {
        if (!connected) return;
        connected = false;
        ports.delete(portId);
        withLastError(error, () => {
          for (const l of [...onDisconnect.listeners]) {
            try {
              l(port);
            } catch (err) {
              console.error(err);
            }
          }
        });
      };
      ports.set(portId, {
        message: (message) => {
          for (const l of [...onMessage.listeners]) {
            try {
              l(message, port);
            } catch (err) {
              console.error(err);
            }
          }
        },
        end,
      });
      bridge.call("native.connect", portId, application).catch((err: unknown) => {
        const text = err instanceof Error ? err.message : String(err);
        // The main process's error arrives as "Error invoking remote method …: Error: <message>".
        end(text.replace(/^.*Error: /, ""));
      });
      return port;
    };
    // electron-chrome-extensions keeps these instead of its own (scripts/build-electron.mjs).
    Object.defineProperty(connectNative, "moonNative", { value: true });
    try {
      Object.defineProperty(runtimeObj, "connectNative", {
        value: connectNative,
        enumerable: true,
        configurable: true,
      });
      Object.defineProperty(runtimeObj, "sendNativeMessage", {
        value: fn("native.send"),
        enumerable: true,
        configurable: true,
      });
    } catch {
      // chrome.runtime is frozen
    }
  }

  // chrome.runtime.onInstalled / onStartup: Electron never fires them, so
  // Luma does. Should Electron fire one itself, its listeners aren't
  // called a second time.
  const runtimeApi = chrome.runtime as Record<string, unknown>;
  for (const [prop, name] of [
    ["onInstalled", "runtime.onInstalled"],
    ["onStartup", "runtime.onStartup"],
  ] as const) {
    type NativeEvent = {
      addListener(l: (...a: unknown[]) => void): void;
      removeListener(l: (...a: unknown[]) => void): void;
    };
    const native = runtimeApi[prop] as NativeEvent | undefined;
    const ours = event(name);
    let nativeFired = false;
    native?.addListener(() => {
      nativeFired = true;
    });
    const wrapped = new Map<(...a: unknown[]) => void, (...a: unknown[]) => void>();
    try {
      Object.defineProperty(runtimeApi, prop, {
        value: {
          addListener(l: (...a: unknown[]) => void) {
            native?.addListener(l);
            const w = (...a: unknown[]) => {
              if (!nativeFired) l(...a);
            };
            wrapped.set(l, w);
            ours.addListener(w);
          },
          removeListener(l: (...a: unknown[]) => void) {
            native?.removeListener(l);
            const w = wrapped.get(l);
            if (w) ours.removeListener(w);
            wrapped.delete(l);
          },
          hasListener: (l: (...a: unknown[]) => void) => wrapped.has(l),
          hasListeners: () => wrapped.size > 0,
        },
        enumerable: true,
        configurable: true,
      });
    } catch {
      // chrome.runtime is frozen: the native event stays
    }
  }

  // chrome.declarativeNetRequest: Electron accepts the calls but applies no
  // rules; Luma keeps and applies them instead.
  if (has("declarativeNetRequest") || has("declarativeNetRequestWithHostAccess")) {
    const native = (chrome.declarativeNetRequest ?? {}) as Record<string, unknown>;
    const api: Record<string, unknown> = {
      DYNAMIC_RULESET_ID: "_dynamic",
      SESSION_RULESET_ID: "_session",
    };
    // Its constants and enums (MAX_NUMBER_OF_DYNAMIC_RULES, ResourceType, …).
    for (const key of Object.keys(native)) if (/^[A-Z]/.test(key)) api[key] = native[key];
    for (const method of [
      "updateDynamicRules",
      "getDynamicRules",
      "updateSessionRules",
      "getSessionRules",
      "updateEnabledRulesets",
      "getEnabledRulesets",
      "updateStaticRules",
      "getDisabledRuleIds",
      "getAvailableStaticRuleCount",
      "isRegexSupported",
      "testMatchOutcome",
      "getMatchedRules",
      "setExtensionActionOptions",
    ])
      api[method] = fn(`declarativeNetRequest.${method}`);
    api.onRuleMatchedDebug = event("declarativeNetRequest.onRuleMatchedDebug");
    try {
      Object.defineProperty(chrome, "declarativeNetRequest", {
        value: api,
        enumerable: true,
        configurable: true,
      });
    } catch {
      // chrome is frozen
    }
  }

  // chrome.permissions: Luma asks for optional permissions and keeps the
  // answer (src/main/extensions.ts). The library's version asks again on
  // every call — NordPass asks before each copy — and forgets at quit.
  {
    const request = fn("permissions.request") as ((...a: unknown[]) => unknown) & {
      moonPermissions?: boolean;
    };
    request.moonPermissions = true;
    try {
      Object.defineProperty(chrome, "permissions", {
        value: {
          request,
          contains: fn("permissions.contains"),
          getAll: fn("permissions.getAll"),
          remove: fn("permissions.remove"),
          onAdded: event("permissions.onAdded"),
          onRemoved: event("permissions.onRemoved"),
        },
        enumerable: true,
        configurable: true,
      });
    } catch {
      // chrome is frozen
    }
  }

  // chrome.proxy: Electron refuses the calls; Luma sets the proxy.
  if (has("proxy")) {
    try {
      Object.defineProperty(chrome, "proxy", {
        value: {
          settings: {
            get: fn("proxy.settings.get"),
            set: fn("proxy.settings.set"),
            clear: fn("proxy.settings.clear"),
            onChange: event("proxy.settings.onChange"),
          },
          onProxyError: event("proxy.onProxyError"),
          Scope: {
            REGULAR: "regular",
            REGULAR_ONLY: "regular_only",
            INCOGNITO_PERSISTENT: "incognito_persistent",
            INCOGNITO_SESSION_ONLY: "incognito_session_only",
          },
          Mode: {
            DIRECT: "direct",
            AUTO_DETECT: "auto_detect",
            PAC_SCRIPT: "pac_script",
            FIXED_SERVERS: "fixed_servers",
            SYSTEM: "system",
          },
        },
        enumerable: true,
        configurable: true,
      });
    } catch {
      // chrome is frozen
    }
  }

  if (has("search")) {
    define("search", {
      query: fn("search.query"),
      Disposition: { CURRENT_TAB: "CURRENT_TAB", NEW_TAB: "NEW_TAB", NEW_WINDOW: "NEW_WINDOW" },
    });
  }

  if (has("debugger")) {
    define("debugger", {
      attach: fn("debugger.attach"),
      detach: fn("debugger.detach"),
      sendCommand: fn("debugger.sendCommand"),
      getTargets: fn("debugger.getTargets"),
      onEvent: event("debugger.onEvent"),
      onDetach: event("debugger.onDetach"),
    });
  }
}

// Not in an offscreen document: Chromium makes those by itself, without an
// isolated world for this script (Electron 45 runs it there all the same).
// Copying from one is seen to in src/main/extension-apis.ts.
if (process.contextIsolated && inExtension()) {
  const listeners = new Map<string, Set<(...args: unknown[]) => void>>();
  ipcRenderer.on(EVENT, (_event, name: string, ...args: unknown[]) => {
    for (const listener of listeners.get(name) ?? []) listener(...args);
  });
  const bridge = {
    // Windows Hello on Windows, Luma's own passkeys elsewhere (passkeys.ts).
    webauthn: true,
    // Errors as Chrome words them, without Electron's "Error invoking remote method …".
    call: (name: string, ...args: unknown[]) =>
      ipcRenderer.invoke(CALL, name, ...args).catch((err: unknown) => {
        const message = err instanceof Error ? err.message : String(err);
        throw new Error(
          message.replace(/^Error invoking remote method '[^']*': (\w*Error: )?/, ""),
        );
      }),
    on: (name: string, listener: (...args: unknown[]) => void) => {
      let set = listeners.get(name);
      if (!set) {
        set = new Set();
        listeners.set(name, set);
        ipcRenderer.send(SUBSCRIBE, name);
      }
      set.add(listener);
    },
  };
  contextBridge.executeInMainWorld({ func: install, args: [bridge] });
  // Copying and pasting with clipboardWrite / clipboardRead (the main
  // process checks them); service workers have no document.
  const declared =
    process.type !== "service-worker" &&
    (contextBridge.executeInMainWorld({
      func: () => {
        const runtime = (globalThis as { chrome?: { runtime?: { getManifest?: () => unknown } } })
          .chrome?.runtime;
        return runtime?.getManifest?.() ?? {};
      },
    }) as object);
  if (declared && declaresClipboard(declared)) {
    const write = (text: string, html: string): boolean =>
      ipcRenderer.sendSync(CLIPBOARD, "write", String(text), String(html)) === true;
    const read = (): string | null => {
      const text: unknown = ipcRenderer.sendSync(CLIPBOARD, "read");
      return typeof text === "string" ? text : null;
    };
    contextBridge.executeInMainWorld({ func: clipboardCommands, args: [write, read] });
  }
}
