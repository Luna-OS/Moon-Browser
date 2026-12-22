/**
 * Two-factor codes in pages (src/preload/otp-fill.ts asks):
 *
 *  - "code": a page's code field got focus. If an account may be for the
 *    site (the vault's hash index says so, without unlocking), Luma
 *    unlocks if needed (the passphrase, in its own dialog), lets the person
 *    pick when there are several, and gives the page that one code.
 *  - "scan" / "link": a page looks like a two-factor setup (an otpauth://
 *    link, or a QR code next to talk of an authenticator app). Luma reads
 *    the QR code from what the tab shows, and if it holds an account Luma
 *    doesn't have yet, asks whether to add it — then fills the first code
 *    into the page's confirmation field.
 *
 * Nothing happens without the person: adding and every code needs their
 * answer in a Luma dialog. The page never learns secrets, only the code it
 * asked for; the origin is the frame's own, never the page's word.
 */
import { ipcMain, type IpcMainInvokeEvent } from "electron";
import { OTP_FILL_CHANNEL } from "@shared/ipc";
import { t } from "@shared/i18n";
import { parseMigration, parseOtpauth, pageKeys, type OtpAccount } from "@shared/otp";
import type { Browser } from "./browser";
import { pageSignal } from "./page-ask";
import type { Ask } from "./passkeys";

/** Per tab: when it last asked, so a page can't keep opening dialogs. */
const lastAsked = new Map<number, number>();
const scans = new Map<number, { url: string; count: number; at: number }>();
const MAX_SCANS_PER_PAGE = 4;

async function qrInTab(contents: Electron.WebContents): Promise<string | null> {
  const { default: jsQR } = await import("jsqr");
  const image = await contents.capturePage();
  if (image.isEmpty()) return null;
  const { width, height } = image.getSize();
  const bitmap = image.toBitmap();
  const w = Math.round(Math.sqrt(bitmap.length / 4 / (height * width)) * width) || width;
  const h = bitmap.length / 4 / w;
  const data = new Uint8ClampedArray(bitmap);
  for (let i = 0; i < data.length; i += 4) [data[i], data[i + 2]] = [data[i + 2], data[i]];
  return jsQR(data, w, h)?.data ?? null;
}

const accountsIn = (text: string): OtpAccount[] =>
  text.startsWith("otpauth-migration:")
    ? (parseMigration(text) ?? [])
    : [parseOtpauth(text)].filter((a): a is OtpAccount => !!a);

export function installOtpFill(browser: Browser): void {
  const vault = browser.authenticator;

  const context = (event: IpcMainInvokeEvent) => {
    const tab = browser.tabFor(event.sender.id);
    const frame = event.senderFrame;
    if (!tab || !frame || tab.window.isPrivate) return null;
    let url: URL;
    try {
      url = new URL(frame.origin);
    } catch {
      return null;
    }
    if (url.protocol !== "https:" && !(url.protocol === "http:" && url.hostname === "localhost"))
      return null;
    const gone = pageSignal(event.sender);
    const ask: Ask = (spec) => {
      tab.window.command({ type: "activate", tabId: tab.id });
      return tab.window.askFull(spec, gone.signal);
    };
    return { tab, host: url.hostname, ask, done: gone.done };
  };

  /** The code to fill: one account's, the person picking among several. */
  const codeFor = async (host: string, ask: Ask, only?: string): Promise<string | null> => {
    let entries = vault.codesFor(host);
    if (only) entries = entries.filter((e) => e.id === only);
    if (!entries.length) return null;
    let chosen = entries[0];
    if (entries.length > 1) {
      const shown = entries.slice(0, 5);
      const answer = await ask({
        tone: "calm",
        glyph: "page",
        title: t("Which two-factor code for {0}?", host),
        buttons: [
          ...shown.map((e) => ({
            label: e.account ? `${e.issuer || host} · ${e.account}` : e.issuer || host,
            style: "secondary" as const,
          })),
          { label: t("Cancel"), style: "secondary" },
        ],
        defaultId: 0,
        cancelId: shown.length,
      });
      if (answer.response >= shown.length) return null;
      chosen = shown[answer.response]!;
    }
    if (chosen.type === "hotp") {
      vault.next(chosen.id);
      return vault.list().find((e) => e.id === chosen.id)?.code || null;
    }
    // A code about to run out: the next one, so the site still takes it.
    if (chosen.remaining < 3)
      return vault.codesFor(host, Date.now() + 3000).find((e) => e.id === chosen.id)?.code ?? null;
    return chosen.code;
  };

  /** Pages where the person said no: left alone until the page is loaded anew. */
  const declined = new WeakSet<Electron.WebContents>();
  const decline = (contents: Electron.WebContents) => {
    declined.add(contents);
    const again = (d: { isMainFrame: boolean; isSameDocument: boolean }) => {
      if (!d.isMainFrame || d.isSameDocument) return;
      declined.delete(contents);
      contents.off("did-start-navigation", again);
    };
    if (!contents.isDestroyed()) contents.on("did-start-navigation", again);
  };

  ipcMain.handle(OTP_FILL_CHANNEL, async (event, kind: unknown, value: unknown) => {
    const c = context(event);
    if (!c) return null;
    try {
      return await answer(event, c, kind, value);
    } finally {
      c.done();
    }
  });

  const answer = async (
    event: IpcMainInvokeEvent,
    c: NonNullable<ReturnType<typeof context>>,
    kind: unknown,
    value: unknown,
  ): Promise<string | null> => {
    const { tab, host, ask } = c;
    const now = Date.now();
    if (kind === "code") {
      if (declined.has(event.sender) || vault.isMuted(host) || !vault.mayHaveCode(host))
        return null;
      // Asked a moment ago (and cancelled, or filled): not again right away.
      if (now - (lastAsked.get(tab.id) ?? 0) < 8000) return null;
      lastAsked.set(tab.id, now);
      const opened =
        vault.isUnlocked ||
        (await browser.passkeys.open(ask, host, "codes", () => vault.mute(host)));
      const code = opened ? await codeFor(host, ask) : null;
      if (!code && !event.sender.isDestroyed() && vault.mayHaveCode(host)) decline(event.sender);
      return code;
    }
    if (kind !== "scan" && kind !== "link") return null;
    // A setup page: at most a few looks per page.
    const url = event.sender.getURL();
    const seen = scans.get(tab.id);
    const state = seen && seen.url === url ? seen : { url, count: 0, at: 0 };
    if (state.count >= MAX_SCANS_PER_PAGE || now - state.at < 3000) return null;
    state.count++;
    state.at = now;
    scans.set(tab.id, state);
    const text =
      kind === "link"
        ? typeof value === "string" && value.length < 4096
          ? value
          : null
        : await qrInTab(event.sender).catch(() => null);
    if (!text) return null;
    const found = accountsIn(text);
    if (!found.length) return null;
    // Already kept (the page shown again): fill its code, nothing to ask.
    const fresh = vault.isUnlocked ? found.filter((a) => !vault.hasAccount(a)) : found;
    if (!fresh.length) return null;
    const first = fresh[0];
    const label = [first.issuer, first.account].filter(Boolean).join(" · ") || host;
    const reply = await ask({
      tone: "calm",
      glyph: "page",
      title: t("Add this two-factor account to Luma?"),
      message: t(
        "{0} — Luma keeps its codes encrypted, and fills them in here when the site asks.",
        label,
      ),
      buttons: [
        { label: t("Not now"), style: "secondary" },
        { label: t("Add"), style: "primary" },
      ],
      defaultId: 1,
      cancelId: 0,
    });
    if (reply.response !== 1) {
      state.count = MAX_SCANS_PER_PAGE;
      return null;
    }
    if (!(await browser.passkeys.open(ask, host, "codes"))) return null;
    const site = pageKeys(host)?.site;
    const result = vault.add(text, site);
    if (!result.ids?.length) return null;
    lastAsked.set(tab.id, Date.now());
    // The site wants the first code to confirm: it goes straight in.
    return codeFor(host, ask, result.ids[0]);
  };
}
