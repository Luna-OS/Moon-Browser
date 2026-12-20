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

const shown = (el: Element) => el.getClientRects().length > 0;
const HINT =
  /one.?time|otp|totp|2fa|mfa|two.?factor|zwei.?faktor|verification|verif|authenticat|security.?code|sicherheitscode|bestätigungscode|einmal|\bcode\b|token|pin/i;
const SETUP =
  /authenticator|authentifizierungs|google auth|two.?factor|2fa|zwei.?faktor|totp|scan (the|this) (qr )?code|qr.?code (scannen|scan)|set ?up.*app|einrichten/i;

/** Whether an input looks like it wants a two-factor code. */
export function isCodeField(el: HTMLInputElement): boolean {
  if (el.disabled || el.readOnly || !shown(el)) return false;
  if (!["text", "tel", "number", ""].includes(el.type)) return false;
  const ac = (el.getAttribute("autocomplete") ?? "").toLowerCase();
  if (ac.includes("one-time-code")) return true;
  if (ac && /username|email|name|tel|address|postal|cc-/.test(ac)) return false;
  const max = el.maxLength;
  const words = [
    el.name,
    el.id,
    el.placeholder,
    el.getAttribute("aria-label"),
    el.labels?.[0]?.textContent,
  ]
    .filter(Boolean)
    .join(" ");
  // One box per digit: six or eight single-character boxes in a row.
  if (max === 1) return digitBoxes(el).length >= 6;
  return (
    HINT.test(words) &&
    (max <= 0 || (max >= 6 && max <= 10)) &&
    !/phone|mobile|zip|postal/i.test(words)
  );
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
  const look = () => {
    if (looks >= 4 || busy) return;
    const link = document.querySelector<HTMLAnchorElement>(
      'a[href^="otpauth:" i], a[href^="otpauth-migration:" i]',
    );
    const field = codeField();
    if (link) {
      looks++;
      if (field) void fillField(field, "link", link.href);
      else void ask("link", link.href);
      return;
    }
    const text = document.body?.innerText.slice(0, 20_000) ?? "";
    if (!SETUP.test(text)) return;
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
    looks++;
    if (field) void fillField(field, "scan");
    else void ask("scan");
  };
  const soon = () => {
    clearTimeout(timer);
    timer = setTimeout(look, 900);
  };
  const start = () => {
    soon();
    new MutationObserver(soon).observe(document.documentElement, {
      childList: true,
      subtree: true,
    });
  };
  if (document.readyState === "loading")
    document.addEventListener("DOMContentLoaded", start, { once: true });
  else start();
}
