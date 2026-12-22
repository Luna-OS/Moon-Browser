/**
 * navigator.credentials for web pages. Electron's own WebAuthn refuses
 * passkeys (discoverable credentials) on every system, so passkey requests
 * go to the main process (src/main/page-webauthn.ts): Windows Hello on
 * Windows, Luma's passkeys on macOS and Linux. A security key the main
 * process leaves to Chromium ("native") still goes through Electron.
 *
 * Runs in the page's world (contextBridge.executeInMainWorld): everything
 * it needs is inside the function. `call` is the bridge to the preload.
 */
export function pageWebAuthn(call: (method: string, ...args: unknown[]) => Promise<unknown>): void {
  const credentials = globalThis.navigator?.credentials as CredentialsContainer | undefined;
  if (!credentials || typeof PublicKeyCredential !== "function") return;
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
    const s = value.replace(/-/g, "+").replace(/_/g, "/");
    const binary = atob(s + "===".slice((s.length + 3) % 4));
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
    };
  };
  const requestJson = (pk: Json) => ({
    rpId: pk.rpId,
    challenge: b64(pk.challenge, "challenge"),
    timeout: pk.timeout,
    allowCredentials: descriptors(pk.allowCredentials, "allowCredentials"),
    userVerification: pk.userVerification,
  });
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
  // On the prototype, where password managers' extensions (NordPass,
  // Bitwarden, 1Password …) put their own: they run after this and wrap it,
  // so they are asked first and fall back to Luma. An own property on
  // navigator.credentials would hide theirs.
  const proto = CredentialsContainer.prototype;
  type Create = (
    this: CredentialsContainer,
    o?: CredentialCreationOptions,
  ) => Promise<Credential | null>;
  type Get = (
    this: CredentialsContainer,
    o?: CredentialRequestOptions,
  ) => Promise<Credential | null>;
  const originalCreate = Object.getOwnPropertyDescriptor(proto, "create")?.value as Create;
  const originalGet = Object.getOwnPropertyDescriptor(proto, "get")?.value as Get;
  const nativeCreate = (options?: CredentialCreationOptions) =>
    originalCreate.call(credentials, options);
  const nativeGet = (options?: CredentialRequestOptions) => originalGet.call(credentials, options);
  let requests = 0;
  const run = async (
    kind: "create" | "get",
    options: CredentialCreationOptions | CredentialRequestOptions,
  ) => {
    // Autofill-style sign-in (mediation "conditional") isn't offered: it waits until aborted.
    // A passkey made in the background ("create") never is: always asked for.
    if ((options as { mediation?: string }).mediation === "conditional") {
      if (kind === "create")
        throw new DOMException("The operation is not allowed.", "NotAllowedError");
      return new Promise<never>((_, reject) => {
        const stop = () => reject(new DOMException("The operation was aborted.", "AbortError"));
        if (options.signal?.aborted) stop();
        else options.signal?.addEventListener("abort", stop, { once: true });
      });
    }
    const pk = options.publicKey as unknown as Json;
    const payload = kind === "create" ? creationJson(pk) : requestJson(pk);
    const signal = options.signal;
    const aborted = () =>
      signal?.reason instanceof Error
        ? signal.reason
        : new DOMException("The operation was aborted.", "AbortError");
    if (signal?.aborted) throw aborted();
    const requestId = `${Date.now()}-${++requests}`;
    const onAbort = () => void call("cancel", requestId);
    signal?.addEventListener("abort", onAbort, { once: true });
    try {
      const reply = (await call(kind, requestId, payload)) as Json;
      if (signal?.aborted) throw aborted();
      if (reply.native)
        return kind === "create"
          ? nativeCreate(options as CredentialCreationOptions)
          : nativeGet(options);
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
  Object.defineProperty(proto, "create", {
    value: function create(options?: CredentialCreationOptions) {
      return options?.publicKey ? run("create", options) : nativeCreate(options);
    },
    writable: true,
    configurable: true,
  });
  Object.defineProperty(proto, "get", {
    value: function get(options?: CredentialRequestOptions) {
      return options?.publicKey ? run("get", options) : nativeGet(options);
    },
    writable: true,
    configurable: true,
  });
  Object.defineProperty(PublicKeyCredential, "isUserVerifyingPlatformAuthenticatorAvailable", {
    value: function isUserVerifyingPlatformAuthenticatorAvailable() {
      return call("isAvailable").then(Boolean, () => false);
    },
    writable: true,
    configurable: true,
  });
  // What newer sites ask instead of the two above and below: the same answers.
  const capabilities = (PublicKeyCredential as { getClientCapabilities?: () => Promise<Json> })
    .getClientCapabilities;
  if (typeof capabilities === "function")
    Object.defineProperty(PublicKeyCredential, "getClientCapabilities", {
      value: async function getClientCapabilities() {
        const own = await capabilities.call(PublicKeyCredential).catch(() => ({}));
        const platform = await call("isAvailable").then(Boolean, () => false);
        return {
          ...own,
          conditionalCreate: false,
          conditionalGet: false,
          passkeyPlatformAuthenticator: platform,
          userVerifyingPlatformAuthenticator: platform,
        };
      },
      writable: true,
      configurable: true,
    });
  Object.defineProperty(PublicKeyCredential, "isConditionalMediationAvailable", {
    value: function isConditionalMediationAvailable() {
      return Promise.resolve(false);
    },
    writable: true,
    configurable: true,
  });
}
