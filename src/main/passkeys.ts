/**
 * Luma's own passkeys, where the system has none Luma can reach: macOS
 * (Apple only lets Developer-ID-signed browsers use iCloud Keychain's) and
 * Linux. Windows uses Windows Hello instead (page-webauthn.ts).
 *
 * The private keys live in the vault of the two-factor codes
 * (authenticator.ts): sealed with AES-256-GCM under the passphrase, and
 * the system's keyring on top. Every use needs the person: Touch ID where
 * the Mac has it, otherwise the passphrase — and the dialog says which site
 * and which account. A key is ES256 (P-256), or ML-DSA (FIPS 204, post-
 * quantum) when the site offers it. Attestation is "none": sites learn
 * nothing about the device.
 */
import { powerMonitor, systemPreferences } from "electron";
import { createHash, generateKeyPairSync, randomBytes, sign, createPrivateKey } from "node:crypto";
import { t } from "@shared/i18n";
import {
  attestationObject,
  authenticatorData,
  chooseAlgorithm,
  coseKey,
  ES256,
  FLAG_UP,
  FLAG_UV,
  ML_DSA_44,
} from "@shared/passkeys";
import {
  fromBase64Url,
  toBase64Url,
  WebAuthnError,
  type AssertionRequest,
  type CreationRequest,
} from "@shared/webauthn";
import type { DialogAnswer, DialogSpec } from "@shared/dialogs";
import { MIN_PASSPHRASE, type Authenticator, type StoredPasskey } from "./authenticator";

/** How long one "Is it you?" lasts for saved passwords. */
const CONFIRMED_MS = 5 * 60_000;

/** Asks in a Luma dialog over the page that wants the passkey. */
export type Ask = (spec: DialogSpec) => Promise<DialogAnswer>;

const sha256 = (data: Uint8Array) => new Uint8Array(createHash("sha256").update(data).digest());

async function mlDsa(alg: number) {
  const mod = await import("@noble/post-quantum/ml-dsa.js");
  return alg === ML_DSA_44 ? mod.ml_dsa44 : mod.ml_dsa65;
}

/** A fresh key pair: the COSE public key and the private key to keep. */
async function newKey(alg: number): Promise<{ cose: Uint8Array; privateKey: string }> {
  if (alg === ES256) {
    const { publicKey, privateKey } = generateKeyPairSync("ec", { namedCurve: "P-256" });
    const jwk = publicKey.export({ format: "jwk" });
    return {
      cose: coseKey(ES256, { x: fromBase64Url(jwk.x, "x"), y: fromBase64Url(jwk.y, "y") }),
      privateKey: privateKey.export({ format: "der", type: "pkcs8" }).toString("base64"),
    };
  }
  const dsa = await mlDsa(alg);
  const keys = dsa.keygen(randomBytes(32));
  return {
    cose: coseKey(alg, { raw: keys.publicKey }),
    privateKey: Buffer.from(keys.secretKey).toString("base64"),
  };
}

async function signWith(p: StoredPasskey, data: Uint8Array): Promise<Uint8Array> {
  if (p.alg === ES256) {
    const key = createPrivateKey({
      key: Buffer.from(p.privateKey, "base64"),
      format: "der",
      type: "pkcs8",
    });
    // WebAuthn wants ES256 signatures DER-encoded.
    return new Uint8Array(sign("sha256", data, { key, dsaEncoding: "der" }));
  }
  const dsa = await mlDsa(p.alg);
  return dsa.sign(data, Buffer.from(p.privateKey, "base64"));
}

const notAllowed = () =>
  new WebAuthnError("NotAllowedError", "The operation either timed out or was not allowed.");

export class LumaPasskeys {
  private confirmedAt = 0;

  constructor(private readonly vault: Authenticator) {}

  /** Whether there is a vault to look in (else a request goes to the system: security keys). */
  hasVault(): boolean {
    return this.vault.status().exists;
  }

  /**
   * Opens the vault if needed: sets it up (the passphrase asked twice) or
   * unlocks it. False when the person cancels.
   */
  async open(
    ask: Ask,
    site: string,
    what: "passkeys" | "codes" = "passkeys",
    /** Offers "Don't ask on this site again"; called when that is ticked and cancelled. */
    onMute?: () => void,
  ): Promise<boolean> {
    if (this.vault.isUnlocked) return true;
    if (!this.vault.status().exists) {
      let problem = "";
      for (;;) {
        const first = await ask({
          tone: "calm",
          glyph: "page",
          title:
            what === "codes" ? t("Two-factor codes for {0}", site) : t("Passkeys for {0}", site),
          message:
            problem +
            t(
              "Luma keeps passkeys encrypted with a passphrase only you know, together with your two-factor codes. Choose it now — at least {0} characters. Nobody can recover it.",
              MIN_PASSPHRASE,
            ),
          input: { value: "", secret: true },
          buttons: [
            { label: t("Cancel"), style: "secondary" },
            { label: t("Continue"), style: "primary" },
          ],
          defaultId: 1,
          cancelId: 0,
        });
        if (first.response !== 1) return false;
        const again = await ask({
          tone: "calm",
          glyph: "page",
          title: t("Repeat the passphrase"),
          input: { value: "", secret: true },
          buttons: [
            { label: t("Cancel"), style: "secondary" },
            { label: t("Set up"), style: "primary" },
          ],
          defaultId: 1,
          cancelId: 0,
        });
        if (again.response !== 1) return false;
        if (first.text !== again.text) {
          problem = `${t("The two passphrases differ.")} `;
          continue;
        }
        const err = await this.vault.create(first.text ?? "");
        if (!err) return true;
        problem = `${t("Choose a passphrase of at least {0} characters.", MIN_PASSPHRASE)} `;
      }
    }
    return this.askPassphrase(
      ask,
      what === "codes"
        ? t("Unlock the two-factor codes for {0}", site)
        : t("Unlock Luma's passkeys for {0}", site),
      null,
      onMute,
    );
  }

  /** Asks for the passphrase until it is right (or the person cancels). */
  private async askPassphrase(
    ask: Ask,
    title: string,
    message: string | null,
    onMute?: () => void,
  ): Promise<boolean> {
    let problem = "";
    for (;;) {
      const answer = await ask({
        tone: "calm",
        glyph: "page",
        title,
        message: problem + (message ?? "") || undefined,
        checkbox: onMute ? t("Don't ask on this site again") : undefined,
        input: { value: "", secret: true },
        buttons: [
          { label: t("Cancel"), style: "secondary" },
          { label: t("Continue"), style: "primary" },
        ],
        defaultId: 1,
        cancelId: 0,
      });
      if (answer.response !== 1) {
        if (answer.checked) onMute?.();
        return false;
      }
      if (await this.vault.verify(answer.text ?? "")) return true;
      const wait = this.vault.status().wait;
      problem = `${wait > 0 ? t("Too many wrong tries — wait {0} seconds.", wait) : t("Wrong passphrase.")} `;
    }
  }

  /**
   * The person confirms, with Touch ID where the Mac has it, otherwise the
   * passphrase (unless they typed it a moment ago to unlock).
   */
  private async verify(ask: Ask, reason: string, title: string, message: string): Promise<boolean> {
    if (process.platform === "darwin" && systemPreferences.canPromptTouchID()) {
      try {
        await systemPreferences.promptTouchID(reason);
        return true;
      } catch {
        // Cancelled, or Touch ID failed: the passphrase can still do it.
      }
    }
    if (this.vault.verifiedWithin(20_000)) {
      const ok = await ask({
        tone: "calm",
        glyph: "page",
        title,
        message,
        buttons: [
          { label: t("Cancel"), style: "secondary" },
          { label: t("Continue"), style: "primary" },
        ],
        defaultId: 1,
        cancelId: 0,
      });
      return ok.response === 1;
    }
    return this.askPassphrase(ask, title, message);
  }

  /**
   * "Is it you?" before something secret is shown (saved passwords): Touch
   * ID, or the vault's passphrase. Asked again after five minutes. Where
   * there is nothing to ask with, it is allowed, as without this.
   */
  async confirm(ask: Ask, reason: string, title: string): Promise<boolean> {
    if (Date.now() - this.confirmedAt < CONFIRMED_MS) return true;
    let ok = false;
    if (process.platform === "darwin" && systemPreferences.canPromptTouchID())
      ok = await systemPreferences.promptTouchID(reason).then(
        () => true,
        () => false,
      );
    if (!ok) {
      if (!this.vault.status().exists)
        return process.platform !== "darwin" || !systemPreferences.canPromptTouchID();
      ok = await this.askPassphrase(ask, title, null);
    }
    if (ok) this.confirmedAt = Date.now();
    return ok;
  }

  /** The screen locks or the computer sleeps: the next look at passwords asks again. */
  listen(): void {
    for (const event of ["lock-screen", "suspend"] as const)
      powerMonitor.on(event as "suspend", () => (this.confirmedAt = 0));
  }

  async create(req: CreationRequest, rpId: string, clientData: Uint8Array, ask: Ask) {
    const alg = chooseAlgorithm(req.algorithms);
    if (alg === null)
      throw new WebAuthnError(
        "NotSupportedError",
        "None of the requested algorithms is supported.",
      );
    if (!(await this.open(ask, rpId))) throw notAllowed();
    const existing = this.vault.passkeysFor(rpId);
    const excluded = new Set(req.exclude.map((d) => toBase64Url(d.id)));
    if (existing.some((p) => excluded.has(p.id)))
      throw new WebAuthnError(
        "InvalidStateError",
        "A passkey for this account is already on this device.",
      );
    const name = req.user.name || req.user.displayName || "";
    const title = t("Create a passkey for {0}?", rpId);
    if (!(await this.verify(ask, t("create a passkey for {0}", rpId), title, name)))
      throw notAllowed();
    const credentialId = randomBytes(32);
    const key = await newKey(alg);
    this.vault.addPasskey({
      id: toBase64Url(credentialId),
      rpId,
      userId: toBase64Url(req.user.id),
      userName: req.user.name ?? "",
      displayName: req.user.displayName ?? "",
      alg,
      privateKey: key.privateKey,
      created: Date.now(),
      used: 0,
    });
    const authData = authenticatorData(
      sha256(new TextEncoder().encode(rpId)),
      FLAG_UP | FLAG_UV,
      0,
      {
        credentialId,
        publicKey: key.cose,
      },
    );
    return {
      id: toBase64Url(credentialId),
      clientDataJSON: toBase64Url(clientData),
      attestationObject: toBase64Url(attestationObject(authData)),
      authenticatorData: toBase64Url(authData),
      transports: ["internal"],
      attachment: "platform",
      publicKeyAlgorithm: alg,
    };
  }

  async get(req: AssertionRequest, rpId: string, clientData: Uint8Array, ask: Ask) {
    if (!(await this.open(ask, rpId))) throw notAllowed();
    const allowed = new Set(req.allow.map((d) => toBase64Url(d.id)));
    const candidates = this.vault
      .passkeysFor(rpId)
      .filter((p) => !allowed.size || allowed.has(p.id))
      .sort((a, b) => b.used - a.used);
    if (!candidates.length) {
      await ask({
        tone: "calm",
        glyph: "page",
        title: t("No passkey for {0}", rpId),
        message: t("Luma has no passkey for this site on this computer."),
        buttons: [{ label: t("OK"), style: "primary" }],
        defaultId: 0,
        cancelId: 0,
      });
      throw notAllowed();
    }
    let chosen = candidates[0];
    if (candidates.length > 1) {
      const shown = candidates.slice(0, 5);
      const answer = await ask({
        tone: "calm",
        glyph: "page",
        title: t("Sign in to {0} with which passkey?", rpId),
        buttons: [
          ...shown.map((p) => ({
            label: p.userName || p.displayName || "—",
            style: "secondary" as const,
          })),
          { label: t("Cancel"), style: "secondary" },
        ],
        defaultId: 0,
        cancelId: shown.length,
      });
      if (answer.response >= shown.length) throw notAllowed();
      chosen = shown[answer.response]!;
    }
    const who = chosen.userName || chosen.displayName;
    const title = t("Sign in to {0}?", rpId);
    if (!(await this.verify(ask, t("sign in to {0} as {1}", rpId, who), title, who)))
      throw notAllowed();
    const authData = authenticatorData(
      sha256(new TextEncoder().encode(rpId)),
      FLAG_UP | FLAG_UV,
      0,
    );
    const signature = await signWith(chosen, Uint8Array.from([...authData, ...sha256(clientData)]));
    this.vault.usedPasskey(chosen.id);
    return {
      id: chosen.id,
      clientDataJSON: toBase64Url(clientData),
      authenticatorData: toBase64Url(authData),
      signature: toBase64Url(signature),
      userHandle: chosen.userId,
    };
  }
}
