/**
 * Two-factor codes in pages (part of the web preload; the main process side
 * is main/otp-fill.ts). Runs in the preload's isolated world: the page
 * can't call into it.
 *
 *  - A code field getting focus asks the browser for the site's code, and
 *    fills it (one field, or one box per digit).
 *  - A page that looks like a two-factor setup — an otpauth:// link, or a
 *    QR code beside words like "authenticator app" — asks the browser to
 *    read the code; if the person adds the account, the first code goes into
 *    the page's confirmation field.
 */
import { ipcRenderer } from "electron";
import { OTP_FILL_CHANNEL } from "@shared/ipc";
import { looksLikeCodeField } from "@shared/otp";

/** How often a page is looked at for a two-factor setup, over its whole life. */
const MAX_CHECKS = 30;

const shown = (el: Element) => el.getClientRects().length > 0;
const SETUP =
  /authenticator|authentifizierungs|google auth|two.?factor|2fa|zwei.?faktor|totp|scan (the|this) (qr )?code|qr.?code (scannen|scan)|set ?up.*app|einrichten/i;

/** The text around a field: its form, or the nearest part of the page with some words. */
function around(el: HTMLInputElement): string {
  if (el.form) return el.form.innerText.slice(0, 2000);
  let node: HTMLElement | null = el.parentElement;
  for (let i = 0; node && i < 6; i++, node = node.parentElement)
    if (node.innerText.length > 120) return node.innerText.slice(0, 2000);
  return "";
}

/** Whether an input looks like it wants a two-factor code. */
export function isCodeField(el: HTMLInputElement): boolean {
  if (el.disabled || el.readOnly || !shown(el)) return false;
  if (!["text", "tel", "number", ""].includes(el.type)) return false;
  // One box per digit: six or eight single-character boxes in a row.
  if (el.maxLength === 1)
    return (
      digitBoxes(el).length >= 6 &&
      !/redeem|einlös|gift|geschenk|voucher|gutschein|captcha/i.test(around(el))
    );
  return looksLikeCodeField({
    autocomplete: el.getAttribute("autocomplete") ?? "",
    words: [
      el.name,
      el.id,
      el.placeholder,
      el.getAttribute("aria-label"),
      el.labels?.[0]?.textContent,
    ]
      .filter(Boolean)
      .join(" "),
    context: `${around(el)} ${document.title}`,
    maxLength: el.maxLength,
  });
}

/** The single-digit boxes a code is split over, in order (or none). */
function digitBoxes(el: HTMLInputElement): HTMLInputElement[] {
  const scope = el.form ?? el.parentElement?.parentElement ?? document;
  const boxes = Array.from(scope.querySelectorAll<HTMLInputElement>("input")).filter(
    (i) =>
      i.maxLength === 1 &&
      !i.disabled &&
      shown(i) &&
      ["text", "tel", "number", ""].includes(i.type),
  );
  return boxes.length >= 6 && boxes.length <= 8 ? boxes : [];
}

/** Sets a field as typing would, so the page's own code (React's too) notices. */
function type(el: HTMLInputElement, value: string): void {
  el.focus({ preventScroll: true });
  // The isolated world sees the element's own setter, not a page framework's.
  el.value = value;
  el.dispatchEvent(
    new InputEvent("input", { bubbles: true, data: value, inputType: "insertText" }),
  );
  el.dispatchEvent(new Event("change", { bubbles: true }));
}

function fill(field: HTMLInputElement, code: string): void {
  const boxes = field.maxLength === 1 ? digitBoxes(field) : [];
  if (boxes.length) {
    boxes.forEach((box, i) => type(box, code[i] ?? ""));
    return;
  }
  type(field, code);
}

const ask = (kind: string, value?: string) =>
  (ipcRenderer.invoke(OTP_FILL_CHANNEL, kind, value) as Promise<string | null>).catch(() => null);

/** The code field on the page now, if there is one. */
function codeField(): HTMLInputElement | null {
  for (const el of Array.from(document.querySelectorAll<HTMLInputElement>("input")))
    if (isCodeField(el) && !el.value) return el;
  return null;
}

export function installOtpFill(): void {
  if (typeof window === "undefined" || typeof document === "undefined") return;
  if (window.location.protocol !== "https:" && window.location.hostname !== "localhost") return;

  let busy = false;
  const fillField = async (field: HTMLInputElement, kind: string, value?: string) => {
    if (busy) return;
    busy = true;
    try {
      const code = await ask(kind, value);
      // Only into a field still empty (the person may have typed meanwhile).
      const target = field.isConnected && !field.value ? field : codeField();
      if (code && target) fill(target, code);
    } finally {
      busy = false;
    }
  };

  document.addEventListener(
    "focusin",
    (e) => {
      const el = e.target;
      if (el instanceof HTMLInputElement && !el.value && isCodeField(el))
        void fillField(el, "code");
    },
    true,
  );

  // A setup page: looked at once it settles, and again when it changes.
  let timer: ReturnType<typeof setTimeout> | undefined;
  let looks = 0;
  let checks = 0;
  const look = () => {
    // Every page runs this: few checks, the cheap ones first, and the page's
    // text (which makes the browser lay it out) only beside a likely QR code.
    if (looks >= 4 || checks >= MAX_CHECKS || busy || document.visibilityState === "hidden") return;
    checks++;
    const link = document.querySelector<HTMLAnchorElement>(
      'a[href^="otpauth:" i], a[href^="otpauth-migration:" i]',
    );
    if (link) {
      const field = codeField();
      looks++;
      if (field) void fillField(field, "link", link.href);
      else void ask("link", link.href);
      return;
    }
    // Something square enough to be a QR code.
    const qr = Array.from(document.querySelectorAll("img, canvas, svg")).some((el) => {
      const r = el.getBoundingClientRect();
      return (
        r.width >= 80 &&
        r.width <= 600 &&
        Math.abs(r.width - r.height) < 12 &&
        r.bottom > 0 &&
        r.top < innerHeight
      );
    });
    if (!qr) return;
    if (!SETUP.test(document.body?.innerText.slice(0, 20_000) ?? "")) return;
    const field = codeField();
    looks++;
    if (field) void fillField(field, "scan");
    else void ask("scan");
  };
  const soon = () => {
    if (looks >= 4 || checks >= MAX_CHECKS) return observer.disconnect();
    clearTimeout(timer);
    timer = setTimeout(look, 900);
  };
  const observer = new MutationObserver(soon);
  const start = () => {
    soon();
    observer.observe(document.documentElement, {
      childList: true,
      subtree: true,
    });
  };
  // A site that changes pages without loading (its settings, say): looked at anew.
  document.addEventListener("visibilitychange", soon);
  let address = window.location.href;
  document.addEventListener(
    "click",
    () =>
      setTimeout(() => {
        if (window.location.href === address) return;
        address = window.location.href;
        looks = checks = 0;
        start();
      }, 500),
    true,
  );
  if (document.readyState === "loading")
    document.addEventListener("DOMContentLoaded", start, { once: true });
  else start();
}
