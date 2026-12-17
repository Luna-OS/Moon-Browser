/**
 * MoonTok's page script. It runs in an isolated world of TikTok's pages
 * (src/main/tab.ts), so TikTok's own scripts can't see or touch it, and it
 * is serialised with Function.prototype.toString: `moonTokPage` must not use
 * anything from outside its own body but its arguments. What it draws (the
 * theme switcher) lives in a closed shadow root.
 *
 * - The theme and the choices: attributes on <html> that theme.ts reads, so
 *   `__moonTok.update(prefs)` (from Luma, when the settings change) applies
 *   them at once. For a dark or light theme it sets TikTok's own colour
 *   scheme attributes to match, which TikTok's fixed colours follow too.
 * - Performance: videos far out of view are paused; one out of view for a
 *   while gives up its decoder and buffer (a plain address only, never a
 *   stream a player feeds, so TikTok can always play it again) and gets it
 *   back before it comes into view.
 * - The DOM is watched by one MutationObserver whose callback only marks
 *   the page dirty; the work runs at most every 400 ms, and never in a loop
 *   of its own (its changes are made with the observer's records ignored).
 * - Shortcuts: ↑/↓ previous/next video, L like, M mute, C comments. TikTok
 *   knows some of them itself; MoonTok acts only when TikTok didn't, a
 *   moment later, so a like is never given and taken back.
 * - The switcher: a small moon at the bottom left; its choice goes to
 *   Luma's settings (through the page's preload, src/preload/web.ts), and
 *   Luma updates every TikTok tab.
 */
import type { TikTokPrefs } from "@shared/tiktok";
import { PICK_ATTRIBUTE, PICK_EVENT, TIKTOK_THEME_LABELS, TIKTOK_THEMES } from "@shared/tiktok";

/** The script for a TikTok page, or the update for one that has it. */
export function tiktokScript(prefs: TikTokPrefs | null): string {
  const themes = TIKTOK_THEMES.map((id) => ({ id, label: TIKTOK_THEME_LABELS[id] }));
  return `(${moonTokPage.toString()})(${JSON.stringify(prefs)}, ${JSON.stringify(themes)}, ${JSON.stringify([PICK_EVENT, PICK_ATTRIBUTE])});`;
}

interface MoonTok {
  update(prefs: TikTokPrefs | null): void;
}

function moonTokPage(
  initial: TikTokPrefs | null,
  themes: { id: string; label: string }[],
  pick: [string, string],
): void {
  const w = window as Window & { __moonTok?: MoonTok };
  if (w.__moonTok) {
    w.__moonTok.update(initial);
    return;
  }

  const html = document.documentElement;
  let prefs: TikTokPrefs | null = null;

  // ---- the theme and the choices, as attributes on <html> ----

  const FLAGS: [keyof TikTokPrefs, string][] = [
    ["calm", "data-moontok-calm"],
    ["hideApp", "data-moontok-hide-app"],
    ["hideBanners", "data-moontok-hide-banners"],
    ["hideCoins", "data-moontok-hide-coins"],
    ["hideSuggestions", "data-moontok-hide-suggestions"],
    ["wide", "data-moontok-wide"],
  ];
  const setAttr = (name: string, value: string | null) => {
    if (value === null) {
      if (html.hasAttribute(name)) html.removeAttribute(name);
    } else if (html.getAttribute(name) !== value) html.setAttribute(name, value);
  };

  /** TikTok's own scheme, as it set it: given back when MoonTok's ends. */
  const SCHEME_ATTRS = ["data-theme", "data-tux-color-scheme"];
  const tikTokScheme = new Map<string, string | null>();
  for (const a of SCHEME_ATTRS) tikTokScheme.set(a, html.getAttribute(a));
  const wantedScheme = () =>
    !prefs || prefs.theme === "original" ? null : prefs.theme === "light" ? "light" : "dark";
  /** Corrections of the scheme in the last few seconds: a cap against a tug of war. */
  let corrections: number[] = [];
  const applyScheme = () => {
    const want = wantedScheme();
    for (const a of SCHEME_ATTRS) {
      const now = html.getAttribute(a);
      if (want === null) {
        const own = tikTokScheme.get(a) ?? null;
        if (own !== null && now !== own) html.setAttribute(a, own);
      } else if (now !== null && now !== want) {
        const t = Date.now();
        corrections = corrections.filter((c) => t - c < 5000);
        if (corrections.length >= 12) return;
        corrections.push(t);
        html.setAttribute(a, want);
      }
    }
  };
  // TikTok changes its scheme (its own setting): remember it, keep ours.
  const schemeWatch = new MutationObserver((records) => {
    for (const r of records) {
      if (!r.attributeName) continue;
      const value = html.getAttribute(r.attributeName);
      if (value !== wantedScheme()) tikTokScheme.set(r.attributeName, value);
    }
    applyScheme();
  });

  const apply = () => {
    setAttr("data-moontok", prefs ? prefs.theme : null);
    for (const [key, attr] of FLAGS) setAttr(attr, prefs && prefs[key] ? "" : null);
    schemeWatch.disconnect();
    applyScheme();
    if (prefs) schemeWatch.observe(html, { attributes: true, attributeFilter: SCHEME_ATTRS });
    renderSwitcher();
  };

  // ---- videos out of view: paused, and after a while without a decoder ----

  const FREE_AFTER = 20_000;
  const outOfView = new Map<HTMLVideoElement, number>();
  const watched = new WeakSet<HTMLVideoElement>();
  const onLive = () => location.pathname.includes("/live");
  const views = new IntersectionObserver(
    (entries) => {
      for (const e of entries) {
        const v = e.target as HTMLVideoElement;
        if (e.isIntersecting) {
          outOfView.delete(v);
          restore(v);
        } else {
          outOfView.set(v, Date.now());
          if (prefs && !v.paused && document.pictureInPictureElement !== v && !onLive()) v.pause();
        }
      }
    },
    // "Far" is more than a screen away: the next video is already near.
    { rootMargin: "100% 0px" },
  );
  const restore = (v: HTMLVideoElement) => {
    const src = v.dataset.moontokSrc;
    if (!src) return;
    delete v.dataset.moontokSrc;
    if (v.getAttribute("src")) return; // TikTok gave it a new one
    const at = Number(v.dataset.moontokTime || 0);
    delete v.dataset.moontokTime;
    v.setAttribute("src", src);
    if (at > 0) v.addEventListener("loadedmetadata", () => (v.currentTime = at), { once: true });
    v.load();
  };
  const freeIdle = () => {
    const now = Date.now();
    for (const [v, since] of outOfView) {
      if (!v.isConnected) {
        outOfView.delete(v);
        continue;
      }
      const src = v.getAttribute("src") || "";
      // Only a plain address: a stream fed by a player (blob:) can't be
      // given back once released.
      if (now - since < FREE_AFTER || !v.paused || !/^https:/i.test(src) || onLive()) continue;
      v.dataset.moontokSrc = src;
      v.dataset.moontokTime = String(v.currentTime || 0);
      v.removeAttribute("src");
      v.load(); // releases the decoder and the buffer
      outOfView.delete(v);
    }
  };
  const videos = document.getElementsByTagName("video");

  // ---- "Get the app" pop-ups: hidden once found (CSS can't read text) ----

  const APP_PROMPT =
    /get (the )?tiktok app|download (the )?(tiktok )?app|open (in )?(the )?(tiktok )?app|app holen|tiktok-app|descargar la app|télécharger l['’]app/i;
  const sweepAppPrompts = () => {
    for (const modal of Array.from(
      document.querySelectorAll<HTMLElement>('[role="dialog"], [class*="-DivModalContainer"]'),
    )) {
      if (modal.hasAttribute("data-moontok-app-prompt")) continue;
      // Never a sign-in or anything to fill in.
      if (modal.querySelector('input, textarea, [data-e2e="login-modal"]')) continue;
      const text = modal.textContent || "";
      if (text.length < 400 && APP_PROMPT.test(text))
        modal.setAttribute("data-moontok-app-prompt", "");
    }
  };

  // ---- the comments panel, for the wide layout ----

  const markComments = () => {
    const list = document.querySelector(
      '[data-e2e="comment-list"], [data-e2e="search-comment-container"], [class*="-DivCommentListContainer"]',
    );
    const old = document.querySelector("[data-moontok-comments]");
    let panel: Element | null = null;
    if (list) {
      const article = list.closest('[data-e2e="recommend-list-item-container"]');
      if (article) {
        panel = list;
        while (panel.parentElement && panel.parentElement !== article) panel = panel.parentElement;
      }
    }
    if (old && old !== panel) old.removeAttribute("data-moontok-comments");
    if (panel && panel !== old) panel.setAttribute("data-moontok-comments", "");
  };

  // ---- one observer, its work batched ----

  let scheduled = 0;
  let lastRun = 0;
  const work = () => {
    scheduled = 0;
    lastRun = Date.now();
    if (!prefs) return;
    for (const v of Array.from(videos)) {
      if (watched.has(v)) continue;
      watched.add(v);
      views.observe(v);
    }
    freeIdle();
    if (prefs.hideApp) sweepAppPrompts();
    if (prefs.wide) markComments();
    if (!host.isConnected) document.documentElement.append(host);
  };
  const schedule = () => {
    if (scheduled) return;
    scheduled = window.setTimeout(work, Math.max(0, 400 - (Date.now() - lastRun)));
  };
  const dom = new MutationObserver(schedule);
  dom.observe(document, { childList: true, subtree: true });
  // Freeing waits for time, not for changes.
  window.setInterval(schedule, 5000);

  // ---- shortcuts ----

  const editable = (t: EventTarget | null) =>
    t instanceof HTMLElement &&
    (t.isContentEditable ||
      /^(INPUT|TEXTAREA|SELECT)$/.test(t.tagName) ||
      !!t.closest("[contenteditable]"));
  /** The visible one of several (the video in the middle of the window). */
  const central = <T extends Element>(selector: string): T | null => {
    let best: T | null = null;
    let bestDistance = Infinity;
    const middle = window.innerHeight / 2;
    for (const el of Array.from(document.querySelectorAll<T>(selector))) {
      const r = el.getBoundingClientRect();
      if (!r.width || !r.height || r.bottom < 0 || r.top > window.innerHeight) continue;
      const d = Math.abs((r.top + r.bottom) / 2 - middle);
      if (d < bestDistance) [best, bestDistance] = [el, d];
    }
    return best;
  };
  const activeItem = () =>
    central<HTMLElement>(
      '[data-e2e="recommend-list-item-container"], [class*="-DivBrowserModeContainer"]',
    );
  const within = (selector: string) => {
    const item = activeItem();
    return (item && item.querySelector<HTMLElement>(selector)) || central<HTMLElement>(selector);
  };
  const press = (el: HTMLElement | null) => {
    if (!el) return false;
    (el.closest<HTMLElement>('button, [role="button"]') || el).click();
    return true;
  };
  const likeState = () => {
    const like = within('[data-e2e="like-icon"], [data-e2e="browse-like-icon"]');
    return like
      ? `${like.getAttribute("aria-pressed")}|${like.innerHTML.length}|${like.innerHTML.slice(0, 200)}`
      : "";
  };
  const activeVideo = () => {
    const item = activeItem();
    return (item && item.querySelector("video")) || central<HTMLVideoElement>("video");
  };
  const commentsOpen = () =>
    document.querySelectorAll(
      '[data-e2e="comment-list"], [data-e2e^="comment-level"], [class*="-DivCommentListContainer"]',
    ).length;
  const position = () => `${location.href}|${activeItem()?.getBoundingClientRect().top ?? ""}`;

  /** Does `act` only if `state` hasn't changed a moment after the key. */
  const unlessTikTokDid = (state: () => unknown, act: () => void) => {
    const before = state();
    window.setTimeout(() => {
      if (state() === before) act();
    }, 220);
  };
  const step = (down: boolean) => {
    if (
      press(
        within(down ? '[data-e2e="feed-navigation-next"]' : '[data-e2e="feed-navigation-prev"]'),
      )
    )
      return;
    if (
      press(
        document.querySelector<HTMLElement>(
          down ? '[data-e2e="arrow-right"]' : '[data-e2e="arrow-left"]',
        ),
      )
    )
      return;
    const item = activeItem();
    const next = down ? item?.nextElementSibling : item?.previousElementSibling;
    if (next instanceof HTMLElement) next.scrollIntoView({ block: "start" });
  };

  window.addEventListener("keydown", (e) => {
    if (!prefs || !prefs.shortcuts || e.defaultPrevented || e.repeat) return;
    if (e.ctrlKey || e.metaKey || e.altKey || editable(e.target)) return;
    if (document.querySelector('[data-e2e="login-modal"]')) return;
    switch (e.key) {
      case "ArrowDown":
      case "ArrowUp": {
        const down = e.key === "ArrowDown";
        unlessTikTokDid(position, () => step(down));
        break;
      }
      case "l":
      case "L":
        unlessTikTokDid(likeState, () =>
          press(within('[data-e2e="like-icon"], [data-e2e="browse-like-icon"]')),
        );
        break;
      case "m":
      case "M": {
        const v = activeVideo();
        unlessTikTokDid(
          () => v?.muted,
          () => {
            if (
              !press(
                within(
                  '[data-e2e="cinema-playback-control-volume"] button, [data-e2e="cinema-playback-control-volume"]',
                ),
              ) &&
              v
            )
              v.muted = !v.muted;
          },
        );
        break;
      }
      case "c":
      case "C":
        unlessTikTokDid(commentsOpen, () =>
          press(within('[data-e2e="comment-icon"], [data-e2e="browse-comment-icon"]')),
        );
        break;
    }
  });

  // ---- the switcher on the page ----

  const host = document.createElement("div");
  host.style.cssText = "position:fixed;left:14px;bottom:14px;z-index:2147483646;";
  const root = host.attachShadow({ mode: "closed" });
  root.innerHTML = `
<style>
  :host { all: initial; }
  * { box-sizing: border-box; font: 500 13px/1.2 "Segoe UI Variable Text", "Segoe UI", system-ui, sans-serif; }
  .moon {
    width: 34px; height: 34px; border-radius: 50%; border: 1px solid rgb(185 174 251 / .3);
    background: #141030; color: #d6cffd; display: grid; place-items: center; cursor: pointer;
    box-shadow: 0 4px 14px rgb(0 0 0 / .35); opacity: .55; transition: opacity .2s;
  }
  .moon:hover, .moon[aria-expanded="true"], .moon:focus-visible { opacity: 1; outline: none; }
  .menu {
    position: absolute; left: 0; bottom: 42px; min-width: 168px; padding: 6px;
    border-radius: 14px; border: 1px solid rgb(185 174 251 / .22); background: #181338;
    box-shadow: 0 12px 32px rgb(0 0 0 / .45); display: none;
  }
  .menu.open { display: block; }
  .title { color: #b3abd6; font-size: 11px; letter-spacing: .04em; text-transform: uppercase; padding: 6px 10px 4px; }
  button.item {
    all: unset; display: flex; align-items: center; gap: 10px; width: 100%; padding: 8px 10px;
    border-radius: 9px; color: #f4f1ff; cursor: pointer; box-sizing: border-box;
  }
  button.item:hover, button.item:focus-visible { background: rgb(185 174 251 / .12); }
  button.item[aria-checked="true"] { background: rgb(185 174 251 / .18); }
  .dot { width: 14px; height: 14px; border-radius: 50%; border: 1px solid rgb(255 255 255 / .25); flex: none; }
  .dot.moon-t { background: linear-gradient(135deg, #0d0a23 50%, #b9aefb 50%); }
  .dot.amoled { background: #000; }
  .dot.light { background: #fff; }
  .dot.original { background: linear-gradient(135deg, #25f4ee 50%, #fe2c55 50%); }
</style>
<div class="menu" role="menu" aria-label="MoonTok">
  <div class="title">MoonTok</div>
  ${themes
    .map(
      (t) =>
        `<button class="item" role="menuitemradio" data-theme="${t.id}"><span class="dot ${t.id === "moon" ? "moon-t" : t.id}"></span>${t.label}</button>`,
    )
    .join("")}
</div>
<button class="moon" aria-label="MoonTok theme" aria-haspopup="menu" aria-expanded="false" title="MoonTok">
  <svg width="16" height="16" viewBox="0 0 16 16" aria-hidden="true"><path fill="currentColor" d="M10.8 1.2a6.6 6.6 0 1 0 4 8.9A5.4 5.4 0 0 1 10.8 1.2Z"/></svg>
</button>`;
  const menu = root.querySelector<HTMLElement>(".menu")!;
  const moon = root.querySelector<HTMLElement>(".moon")!;
  const open = (yes: boolean) => {
    menu.classList.toggle("open", yes);
    moon.setAttribute("aria-expanded", String(yes));
  };
  moon.addEventListener("click", () => open(!menu.classList.contains("open")));
  for (const item of Array.from(root.querySelectorAll<HTMLElement>("button.item"))) {
    item.addEventListener("click", () => {
      const theme = item.dataset.theme!;
      open(false);
      if (!prefs) return;
      // At once here; Luma saves it and tells the other TikTok tabs.
      prefs = { ...prefs, theme: theme as TikTokPrefs["theme"] };
      apply();
      html.setAttribute(pick[1], theme);
      document.dispatchEvent(new Event(pick[0]));
      html.removeAttribute(pick[1]);
    });
  }
  document.addEventListener("pointerdown", (e) => {
    if (!e.composedPath().includes(host)) open(false);
  });
  host.addEventListener("keydown", (e) => {
    if (e.key === "Escape") open(false);
    e.stopPropagation(); // the page's shortcuts are not for the switcher
  });
  const renderSwitcher = () => {
    host.style.display = prefs ? "" : "none";
    for (const item of Array.from(root.querySelectorAll<HTMLElement>("button.item")))
      item.setAttribute("aria-checked", String(prefs?.theme === item.dataset.theme));
  };
  document.documentElement.append(host);

  w.__moonTok = {
    update(next) {
      prefs = next;
      apply();
      if (!prefs) {
        for (const v of Array.from(videos)) restore(v);
        outOfView.clear();
      }
      schedule();
    },
  };
  w.__moonTok.update(initial);
}
