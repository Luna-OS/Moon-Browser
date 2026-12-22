/**
 * Saved passwords in pages (part of the web preload; the main process side
 * is main/passwords.ts).
 *
 * Runs in the preload's isolated world, which shares the page's DOM but
 * not its scripts: the page can't call into it, and the account list is a
 * closed shadow root it can't look into. A sign-in form is filled with the
 * site's last used login when it is empty; with more than one saved, the
 * list opens on the field to pick another. When a form with a password is
 * sent, the browser offers to save it. A field for a new password (signing up,
 * changing it) offers a strong one instead.
 */
import { ipcRenderer } from "electron";
import {
  PASSWORD_FILL_CHANNEL,
  PASSWORD_LABELS_CHANNEL,
  PASSWORD_SUBMIT_CHANNEL,
} from "@shared/ipc";
import type { FillLogin, PasswordLabels } from "@shared/passwords";
import { generatePassword, GENERATED_LENGTH } from "@shared/password-tools";

const NAME_TYPES = new Set(["text", "email", "tel", ""]);

const shown = (el: HTMLElement) => el.getClientRects().length > 0;

function passwordFields(scope: ParentNode = document): HTMLInputElement[] {
  return Array.from(scope.querySelectorAll<HTMLInputElement>("input[type=password]")).filter(
    (el) => !el.disabled && shown(el),
  );
}

/** A field that is only for a name or e-mail (the first step of a two-step sign-in). */
function nameOnlyField(): HTMLInputElement | null {
  const el = document.querySelector<HTMLInputElement>(
    'input[autocomplete~="username" i], input[autocomplete~="email" i][name*="user" i], input[type=email][autocomplete~="username" i]',
  );
  return el && !el.disabled && shown(el) ? el : null;
}

/** The name field of a password field: the visible text field before it. */
function usernameFor(password: HTMLInputElement): HTMLInputElement | null {
  const scope: ParentNode = password.form ?? document;
  const marked = scope.querySelector<HTMLInputElement>('input[autocomplete~="username" i]');
  if (marked && marked !== password && !marked.disabled && shown(marked)) return marked;
  const inputs = Array.from(scope.querySelectorAll<HTMLInputElement>("input"));
  for (let i = inputs.indexOf(password) - 1; i >= 0; i--) {
    const el = inputs[i];
    if (el && NAME_TYPES.has(el.type) && !el.disabled && !el.readOnly && shown(el)) return el;
  }
  return null;
}

const OLD_PASSWORD = /old|current|existing|\balt|aktuell|bisherig|ancien|actuel|actual|attuale/i;
const wordsOf = (el: HTMLInputElement) =>
  [el.name, el.id, el.placeholder, el.getAttribute("aria-label"), el.labels?.[0]?.textContent].join(
    " ",
  );

/**
 * The fields for a new password in the form around `field`: marked as such,
 * or the two of a sign-up (password, again) or the last two of a change (old,
 * new, again). Empty when the form is a sign-in.
 */
export function newPasswordFields(field: HTMLInputElement): HTMLInputElement[] {
  const all = passwordFields(field.form ?? document);
  const marked = all.filter((p) => /new-password/i.test(p.autocomplete));
  const fresh = marked.length
    ? marked
    : all.filter(
        (p) => !/current-password/i.test(p.autocomplete) && !OLD_PASSWORD.test(wordsOf(p)),
      );
  if (!marked.length && all.length < 2) return [];
  const last = fresh.length > 2 ? fresh.slice(-2) : fresh;
  return last.includes(field) ? last : [];
}

/** Sets a field as typing would, so the page's own code (React's too) notices. */
function setValue(el: HTMLInputElement, value: string): void {
  if (el.value === value) return;
  el.focus({ preventScroll: true });
  el.value = value;
  el.dispatchEvent(new Event("input", { bubbles: true }));
  el.dispatchEvent(new Event("change", { bubbles: true }));
}

export function installPasswords(): void {
  if (typeof window === "undefined" || typeof document === "undefined") return;
  if (window.location.protocol !== "https:" && window.location.protocol !== "http:") return;

  let logins: FillLogin[] | null = null;
  let asking: Promise<FillLogin[]> | null = null;
  const filled = new WeakSet<HTMLInputElement>();
  let typedByPerson = false;

  const ask = () =>
    (asking ??= (ipcRenderer.invoke(PASSWORD_FILL_CHANNEL) as Promise<FillLogin[]>)
      .catch(() => [])
      .then((list) => (logins = Array.isArray(list) ? list : [])));

  const fill = (password: HTMLInputElement | null, name: HTMLInputElement | null, l: FillLogin) => {
    const active = document.activeElement;
    if (name && l.username) setValue(name, l.username);
    if (password) setValue(password, l.password);
    if (active instanceof HTMLElement && active !== document.activeElement)
      active.focus({ preventScroll: true });
  };

  /** Fills each empty sign-in form once, with the last used login. */
  const autofill = () => {
    const best = logins?.[0];
    if (!best || typedByPerson) return;
    for (const password of passwordFields()) {
      if (filled.has(password) || password.value) continue;
      // A form with a second password field is one for a new password: not filled.
      if (passwordFields(password.form ?? document).length > 1) continue;
      filled.add(password);
      const name = usernameFor(password);
      if (name?.value && name.value !== best.username) {
        const match = logins?.find((l) => l.username === name.value);
        if (match) fill(password, null, match);
        continue;
      }
      fill(password, name, best);
    }
    const nameStep = nameOnlyField();
    if (nameStep && !filled.has(nameStep) && !nameStep.value && best.username) {
      filled.add(nameStep);
      fill(null, nameStep, best);
    }
  };

  let scheduled = 0;
  const scan = () => {
    scheduled = 0;
    if (!passwordFields().length && !nameOnlyField()) return;
    if (logins) autofill();
    else void ask().then(autofill);
  };
  const scanSoon = () => {
    if (!scheduled) scheduled = window.setTimeout(scan, 250);
  };

  document.addEventListener("DOMContentLoaded", scanSoon, { once: true });
  window.addEventListener("load", scanSoon, { once: true });
  document.addEventListener(
    "readystatechange",
    () => {
      if (document.readyState !== "loading") {
        const observer = new MutationObserver(scanSoon);
        observer.observe(document.documentElement, { childList: true, subtree: true });
      }
    },
    { once: true },
  );

  /* -------- The list of saved accounts, on the field -------- */

  let picker: { host: HTMLElement; for: HTMLInputElement } | null = null;
  const closePicker = () => {
    picker?.host.remove();
    picker = null;
  };

  let labels: PasswordLabels | null = null;
  const loadLabels = async () => {
    labels ??= await (ipcRenderer.invoke(PASSWORD_LABELS_CHANNEL) as Promise<PasswordLabels>).catch(
      () => null,
    );
  };

  const openPicker = async (field: HTMLInputElement) => {
    const fresh = field.type === "password" && !field.value ? newPasswordFields(field) : [];
    if (!fresh.length && (!logins || logins.length < 2)) return;
    if (picker?.for === field) return;
    await loadLabels();
    if (document.activeElement !== field || !labels) return;
    closePicker();
    const password = field.type === "password" ? field : passwordFields(field.form ?? document)[0];
    const name = field.type === "password" ? usernameFor(field) : field;
    const host = document.createElement("div");
    const root = host.attachShadow({ mode: "closed" });
    const r = field.getBoundingClientRect();
    const dark = window.matchMedia("(prefers-color-scheme: dark)").matches;
    root.innerHTML = `<style>
      :host { all: initial; }
      .list { position: fixed; z-index: 2147483647; min-width: 220px; max-width: 360px; max-height: 260px; overflow: auto;
        font: 13px system-ui, sans-serif; border-radius: 8px; padding: 4px; box-sizing: border-box;
        background: ${dark ? "#26262b" : "#fff"}; color: ${dark ? "#eee" : "#222"};
        border: 1px solid ${dark ? "#3a3a40" : "#d6d6db"}; box-shadow: 0 6px 24px rgba(0,0,0,.2); }
      .head { padding: 4px 8px 6px; font-size: 11px; opacity: .65; }
      button { all: unset; display: block; box-sizing: border-box; width: 100%; padding: 6px 8px; border-radius: 6px;
        cursor: pointer; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
      button:hover, button:focus { background: ${dark ? "#35353c" : "#eef0f5"}; }
      .dots { opacity: .5; margin-left: 6px; letter-spacing: 1px; }
    </style><div class="list" role="listbox"><div class="head"></div></div>`;
    const list = root.querySelector(".list") as HTMLElement;
    list.style.left = `${Math.max(4, Math.min(r.left, window.innerWidth - 230))}px`;
    list.style.top = `${r.bottom + 4}px`;
    root.querySelector(".head")!.textContent = fresh.length ? labels.strong : labels.saved;
    if (fresh.length) {
      const limits = fresh.map((p) => p.maxLength).filter((n) => n > 0);
      const strong = generatePassword(Math.min(GENERATED_LENGTH, ...limits));
      const button = document.createElement("button");
      button.type = "button";
      button.setAttribute("role", "option");
      button.style.fontFamily = "ui-monospace, monospace";
      button.textContent = strong;
      button.addEventListener("mousedown", (e) => e.preventDefault());
      button.addEventListener("click", (e) => {
        if (!e.isTrusted) return;
        closePicker();
        for (const p of fresh) setValue(p, strong);
      });
      list.append(button);
    }
    for (const l of fresh.length ? [] : (logins ?? [])) {
      const button = document.createElement("button");
      button.type = "button";
      button.setAttribute("role", "option");
      button.textContent = l.username || labels.noName;
      const dots = document.createElement("span");
      dots.className = "dots";
      dots.textContent = "••••••";
      button.append(dots);
      // Keeps the field focused; only a real click counts, not a page's script.
      button.addEventListener("mousedown", (e) => e.preventDefault());
      button.addEventListener("click", (e) => {
        if (!e.isTrusted) return;
        closePicker();
        fill(password ?? null, name, l);
      });
      list.append(button);
    }
    document.documentElement.append(host);
    picker = { host, for: field };
  };

  document.addEventListener(
    "focusin",
    (e) => {
      const field = e.target;
      if (!(field instanceof HTMLInputElement) || !e.isTrusted) return;
      const isPassword = field.type === "password";
      const isName =
        !isPassword &&
        NAME_TYPES.has(field.type) &&
        (passwordFields(field.form ?? document).some((p) => usernameFor(p) === field) ||
          nameOnlyField() === field);
      if (!isPassword && !isName) return closePicker();
      if (logins) void openPicker(field);
      else void ask().then(() => document.activeElement === field && void openPicker(field));
    },
    true,
  );
  document.addEventListener(
    "focusout",
    () =>
      setTimeout(() => {
        if (picker && document.activeElement !== picker.for) closePicker();
      }, 150),
    true,
  );
  window.addEventListener("scroll", closePicker, { capture: true, passive: true });
  window.addEventListener("resize", closePicker, { passive: true });

  /* -------- Offering to save -------- */

  let lastSent = "";
  const send = (username: string, password: string) => {
    const key = `${username}\n${password}`;
    if (key === lastSent) return;
    lastSent = key;
    setTimeout(() => {
      if (lastSent === key) lastSent = "";
    }, 3000);
    ipcRenderer.send(PASSWORD_SUBMIT_CHANNEL, { username, password });
  };

  /** Reads what a sign-in (or sign-up, or password change) form is about to send. */
  const capture = (scope: ParentNode) => {
    const withValue = passwordFields(scope).filter((p) => p.value);
    if (!withValue.length) {
      // The name step of a two-step sign-in.
      const step = nameOnlyField();
      if (step?.value && (scope === document || scope.contains(step))) send(step.value, "");
      return;
    }
    // A change of password (old, new, new again): the new one.
    const last = withValue[withValue.length - 1];
    const first = withValue[0];
    send(usernameFor(first)?.value ?? "", last.value);
  };

  document.addEventListener(
    "submit",
    (e) => {
      if (e.target instanceof HTMLFormElement) capture(e.target);
    },
    true,
  );
  document.addEventListener(
    "keydown",
    (e) => {
      if (!e.isTrusted) return;
      const target = e.target;
      if (target instanceof HTMLInputElement) {
        // Typing one's own: the offer steps aside.
        if (e.key === "Escape" || (picker && e.key.length === 1)) closePicker();
        else if (e.key !== "Tab") typedByPerson = typedByPerson || target.type === "password";
        if (e.key === "Enter") capture(target.form ?? document);
      }
    },
    true,
  );
  document.addEventListener(
    "click",
    (e) => {
      if (!e.isTrusted || !(e.target instanceof Element)) return;
      const button = e.target.closest(
        'button, input[type=submit], input[type=button], [role=button], a[href="#"], a:not([href])',
      );
      if (!button) return;
      const form = button.closest("form");
      capture(form ?? document);
    },
    true,
  );
}
