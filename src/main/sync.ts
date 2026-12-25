/**
 * Sync with Luma for Android in the same Wi-Fi (Settings → Sync). While it
 * is on, the computer answers on port 47913, and only addresses of the
 * private network. The phone comes to it: it pairs once by scanning a QR
 * code, then sends its bookmarks, reading list and open tabs whenever it
 * opens, and gets back the merged lists and this computer's tabs.
 *
 * Every message is encrypted and checked (sync-crypto.ts), its time and
 * nonce refuse replays, and too many failures in a short while close the
 * door for a few minutes. The pairs' keys are kept encrypted with the
 * system's keyring; without one, there is no pairing at all.
 */
import { safeStorage } from "electron";
import { copyFileSync, existsSync, writeFileSync } from "node:fs";
import { createServer, type IncomingMessage, type Server, type ServerResponse } from "node:http";
import { networkInterfaces, hostname } from "node:os";
import { randomUUID } from "node:crypto";
import QRCode from "qrcode";
import { t } from "@shared/i18n";
import {
  isPrivateAddress,
  mergeBookmarks,
  mergeReading,
  mergeTombstones,
  MESSAGE_WINDOW_MS,
  PAIRING_WINDOW_MS,
  pairingText,
  parseSyncMessage,
  SYNC_VERSION,
  type SyncMessage,
  type SyncTab,
} from "@shared/sync";
import type { Browser } from "./browser";
import { profilePath } from "./paths";
import { readFileSettledSync, replaceFileSync } from "./replace-file";
import {
  b64u,
  newPairing,
  open,
  pairedProof,
  pairKey,
  pairProof,
  sameBytes,
  seal,
  unb64u,
  type Pairing,
} from "./sync-crypto";

export const SYNC_PORT = 47913;
const MAX_BODY = 4 * 1024 * 1024;

export interface SyncDevice {
  id: string;
  name: string;
  /** The pair's key, base64url (only ever in the encrypted file). */
  key: string;
  pairedAt: number;
  lastSync: number;
  /** Its open tabs, as last sent. */
  tabs: SyncTab[];
}

interface Stored {
  /** This computer's id in the pairs. */
  id: string;
  devices: SyncDevice[];
}

export interface SyncStatus {
  enabled: boolean;
  /** False where the system has no keyring: pairing is refused. */
  canEncrypt: boolean;
  /** The server is up (false when the port was taken). */
  listening: boolean;
  devices: { id: string; name: string; pairedAt: number; lastSync: number; tabs: number }[];
}

export class SyncService {
  private readonly file = profilePath("sync.bin");
  private data: Stored | null = null;
  private server: Server | null = null;
  private pairing: Pairing | null = null;
  private readonly seen = new Map<string, number>();
  private failures: number[] = [];
  private lockedUntil = 0;
  /** There is a file, but this run couldn't open it: a copy is kept before it is written over. */
  private unreadable = false;

  constructor(private readonly browser: Browser) {}

  // ---- Keys, kept encrypted ----

  canEncrypt(): boolean {
    try {
      return (
        safeStorage.isEncryptionAvailable() &&
        (process.platform !== "linux" || safeStorage.getSelectedStorageBackend() !== "basic_text")
      );
    } catch {
      return false;
    }
  }

  private load(): Stored {
    if (this.data) return this.data;
    let stored: Stored = { id: randomUUID(), devices: [] };
    if (existsSync(this.file) && this.canEncrypt()) {
      try {
        const raw = JSON.parse(safeStorage.decryptString(readFileSettledSync(this.file))) as Stored;
        if (typeof raw.id === "string" && Array.isArray(raw.devices)) stored = raw;
      } catch (err) {
        console.warn("[sync] the paired devices can't be read:", err);
        this.unreadable = true;
      }
    }
    this.data = stored;
    return stored;
  }

  private save(): void {
    if (!this.data || !this.canEncrypt()) return;
    const sealed = safeStorage.encryptString(JSON.stringify(this.data));
    if (this.unreadable) {
      copyFileSync(this.file, `${this.file}.unreadable-${Date.now()}`);
      this.unreadable = false;
    }
    const tmp = `${this.file}.tmp`;
    writeFileSync(tmp, sealed, { mode: 0o600 });
    replaceFileSync(tmp, this.file);
  }

  status(): SyncStatus {
    const data = this.load();
    return {
      enabled: this.browser.settings.syncEnabled,
      canEncrypt: this.canEncrypt(),
      listening: this.server?.listening ?? false,
      devices: data.devices.map((d) => ({
        id: d.id,
        name: d.name,
        pairedAt: d.pairedAt,
        lastSync: d.lastSync,
        tabs: d.tabs.length,
      })),
    };
  }

  /** The tabs open on the paired devices, for the palette. */
  remoteTabs(): { device: string; tabs: SyncTab[] }[] {
    return this.load()
      .devices.filter((d) => d.tabs.length)
      .map((d) => ({ device: d.name, tabs: d.tabs }));
  }

  removeDevice(id: string): void {
    const data = this.load();
    data.devices = data.devices.filter((d) => d.id !== id);
    this.save();
    this.browser.notifyInternal("sync");
    this.browser.updateAllWindows();
  }

  // ---- The server ----

  /** Starts or stops answering, as the setting says. */
  apply(): void {
    const on = this.browser.settings.syncEnabled && this.canEncrypt();
    if (on && !this.server) this.listen();
    if (!on && this.server) {
      this.server.close();
      this.server = null;
      this.pairing = null;
    }
  }

  stop(): void {
    this.server?.close();
    this.server = null;
  }

  private listen(): void {
    const server = createServer((req, res) => void this.handle(req, res));
    server.on("error", (err) => {
      console.warn("[sync] can't listen:", err);
      this.server = null;
      this.browser.notifyInternal("sync");
    });
    server.listen(SYNC_PORT, "0.0.0.0", () => this.browser.notifyInternal("sync"));
    this.server = server;
  }

  /** The computer's addresses in the private network, for the QR code. */
  private addresses(): string[] {
    return Object.values(networkInterfaces())
      .flat()
      .filter((a) => a && a.family === "IPv4" && !a.internal && isPrivateAddress(a.address))
      .map((a) => a!.address);
  }

  /** A QR code to pair a phone with, good for two minutes and one pairing. */
  async startPairing(): Promise<{ qr: string; text: string; expires: number } | null> {
    if (!this.server || !this.canEncrypt()) return null;
    const now = Date.now();
    this.pairing = newPairing(now, PAIRING_WINDOW_MS);
    const text = pairingText({
      v: SYNC_VERSION,
      hosts: this.addresses(),
      port: SYNC_PORT,
      secret: b64u(this.pairing.secret),
      key: b64u(this.pairing.publicKey),
      name: hostname().slice(0, 60) || "Luma",
    });
    const qr = await QRCode.toDataURL(text, { errorCorrectionLevel: "M", margin: 2, width: 320 });
    return { qr, text, expires: this.pairing.expires };
  }

  private refused(res: ServerResponse, status = 403): void {
    const now = Date.now();
    this.failures = this.failures.filter((t) => now - t < 60_000);
    this.failures.push(now);
    // Someone guessing: the door closes for five minutes.
    if (this.failures.length > 20) this.lockedUntil = now + 5 * 60_000;
    res.writeHead(status).end();
  }

  private async handle(req: IncomingMessage, res: ServerResponse): Promise<void> {
    if (!isPrivateAddress(req.socket.remoteAddress ?? "")) {
      res.writeHead(403).end();
      return;
    }
    if (Date.now() < this.lockedUntil) {
      res.writeHead(429).end();
      return;
    }
    if (req.method !== "POST") return this.refused(res, 405);
    const body = await readBody(req).catch(() => null);
    if (body === null) return this.refused(res, 413);
    if (req.url === "/luma-sync/pair") return this.pair(body, res);
    if (req.url === "/luma-sync") return this.sync(req, body, res);
    this.refused(res, 404);
  }

  private async pair(body: string, res: ServerResponse): Promise<void> {
    const pairing = this.pairing;
    // One try per QR code: whatever happens, it is used up.
    this.pairing = null;
    let request: { id?: unknown; name?: unknown; key?: unknown; proof?: unknown };
    try {
      request = JSON.parse(body) as typeof request;
    } catch {
      return this.refused(res, 400);
    }
    const id = typeof request.id === "string" ? request.id : "";
    const key = typeof request.key === "string" ? request.key : "";
    const proof = typeof request.proof === "string" ? request.proof : "";
    if (!pairing || Date.now() > pairing.expires || !/^[A-Za-z0-9-]{8,64}$/.test(id))
      return this.refused(res);
    if (!sameBytes(unb64u(proof), pairProof(pairing.secret, id, key))) return this.refused(res);
    const name =
      (typeof request.name === "string" ? request.name : "")
        .replace(/\s+/g, " ")
        .trim()
        .slice(0, 60) || "Phone";
    // Its person says yes on this computer: a QR code seen by someone else isn't enough.
    const win = this.browser.focusedWindow();
    const answer = win
      ? await win.ask({
          tone: "calm",
          glyph: "permission",
          title: t("Sync with “{0}”?", name),
          message: t(
            "Its bookmarks, reading list and open tabs are exchanged with this computer, encrypted, whenever both are in this network.",
          ),
          buttons: [
            { label: "Cancel", style: "secondary" },
            { label: "Sync", style: "primary" },
          ],
          defaultId: 1,
          cancelId: 0,
        })
      : 0;
    if (answer !== 1) return this.refused(res);
    let pairKeyBytes: Buffer;
    try {
      pairKeyBytes = pairKey(pairing.ecdh, unb64u(key), pairing.secret);
    } catch {
      return this.refused(res, 400);
    }
    const data = this.load();
    data.devices = data.devices.filter((d) => d.id !== id);
    data.devices.push({
      id,
      name,
      key: b64u(pairKeyBytes),
      pairedAt: Date.now(),
      lastSync: 0,
      tabs: [],
    });
    this.save();
    this.browser.notifyInternal("sync");
    res
      .writeHead(200, { "content-type": "application/json" })
      .end(JSON.stringify({ computer: data.id, proof: b64u(pairedProof(pairing.secret, id)) }));
  }

  private sync(req: IncomingMessage, body: string, res: ServerResponse): void {
    const id = String(req.headers["x-luma-device"] ?? "");
    const device = this.load().devices.find((d) => d.id === id);
    if (!device) return this.refused(res);
    const key = unb64u(device.key);
    const opened = open(key, id, "to-computer", body.trim());
    if (!opened) return this.refused(res);
    let message: SyncMessage | null = null;
    try {
      message = parseSyncMessage(JSON.parse(opened.text));
    } catch {
      message = null;
    }
    const now = Date.now();
    if (!message || message.from.id !== id) return this.refused(res, 400);
    // Not replayed: recent, and this nonce not seen before.
    for (const [nonce, until] of this.seen) if (until < now) this.seen.delete(nonce);
    if (Math.abs(now - message.time) > MESSAGE_WINDOW_MS || this.seen.has(opened.nonce))
      return this.refused(res);
    this.seen.set(opened.nonce, now + 2 * MESSAGE_WINDOW_MS);

    const reply = this.merge(device, message, now);
    device.lastSync = now;
    device.tabs = message.tabs;
    this.save();
    this.browser.notifyInternal("sync");
    this.browser.notifyInternal("bookmarks");
    this.browser.notifyInternal("reading");
    this.browser.updateAllWindows();
    res
      .writeHead(200, { "content-type": "text/plain" })
      .end(seal(key, id, "to-phone", JSON.stringify(reply)));
  }

  /** Brings the phone's lists into the profile, and answers with the merged ones. */
  private merge(device: SyncDevice, message: SyncMessage, now: number): SyncMessage {
    const profile = this.browser.profile;
    const removedHere = profile.syncRemoved.get();
    const removed = {
      bookmarks: mergeTombstones(removedHere.bookmarks, message.removed.bookmarks, now),
      reading: mergeTombstones(removedHere.reading, message.removed.reading, now),
    };
    profile.syncRemoved.set(removed);

    // Bookmarks: the phone's new ones go into a folder of their own.
    const mine = profile.bookmarks
      .get()
      .filter((b) => !b.isFolder && /^https?:/.test(b.url))
      .map((b) => ({ url: b.url, title: b.title, addedAt: b.created }));
    const merged = mergeBookmarks(mine, message.bookmarks, removed.bookmarks);
    const keep = new Set(merged.map((b) => b.url));
    for (const b of profile.bookmarks.get())
      if (!b.isFolder && /^https?:/.test(b.url) && !keep.has(b.url)) profile.dropBookmark(b.id);
    const known = new Set(mine.map((b) => b.url));
    const incoming = merged.filter((b) => !known.has(b.url));
    if (incoming.length) {
      const folderName = t("From {0}", device.name);
      const folder =
        profile.bookmarks.get().find((b) => b.isFolder && b.title === folderName) ??
        profile.addBookmarkFolder(folderName, null);
      for (const b of incoming) profile.addBookmark(b.url, b.title, null, folder.id);
    }

    // The reading list.
    const reading = mergeReading(
      profile.reading.get().map((r) => ({ ...r })),
      message.reading,
      removed.reading,
    );
    profile.setReading(reading);

    const tabs = this.browser
      .allTabs()
      .filter((tab) => !tab.window.isPrivate && /^https?:/.test(tab.url))
      .slice(0, 500)
      .map((tab) => ({ url: tab.url, title: tab.title }));
    return {
      v: SYNC_VERSION,
      from: { id: this.load().id, name: hostname().slice(0, 60) || "Luma" },
      time: now,
      bookmarks: merged,
      reading,
      removed,
      tabs,
    };
  }
}

function readBody(req: IncomingMessage): Promise<string> {
  return new Promise((resolve, reject) => {
    const chunks: Buffer[] = [];
    let size = 0;
    req.on("data", (chunk: Buffer) => {
      size += chunk.length;
      if (size > MAX_BODY) {
        reject(new Error("too large"));
        req.destroy();
        return;
      }
      chunks.push(chunk);
    });
    req.on("end", () => resolve(Buffer.concat(chunks).toString("utf8")));
    req.on("error", reject);
  });
}
