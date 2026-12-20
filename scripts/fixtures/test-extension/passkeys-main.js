// As password managers do (NordPass' js/passkeys.js): in the page's own
// world from the start, wrapping CredentialsContainer.prototype. A request
// with a one-byte challenge is "this extension's passkey"; others go on to
// what was there before (Luma's, src/preload/page-webauthn.ts).
CredentialsContainer.prototype.get = new Proxy(CredentialsContainer.prototype.get, {
  apply(target, self, args) {
    const challenge = args[0]?.publicKey?.challenge;
    if (challenge && challenge.byteLength === 1) return Promise.resolve({ id: "from-extension" });
    return Reflect.apply(target, self, args);
  },
});
