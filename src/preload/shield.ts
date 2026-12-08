/**
 * Luma Shield's cosmetic filtering in web pages (top frames): asks the main
 * process for the page's hiding rules and scriptlets as it starts, then for
 * the generic rules that match the classes and ids in the page, also as
 * new ones appear. The main process inserts the CSS and runs the scriptlets
 * (src/main/adblock.ts).
 */
import { ipcRenderer } from "electron";

const CHANNEL = "luma:shield-cosmetics";
const IGNORED = new Set(["BR", "HEAD", "LINK", "META", "SCRIPT", "STYLE", "TEMPLATE"]);

function ask(found?: { classes: string[]; ids: string[] }): void {
  void ipcRenderer.invoke(CHANNEL, window.location.href, found).catch(() => {});
}

if (window === window.top && /^https?:/.test(window.location.href)) {
  ask();

  window.addEventListener(
    "DOMContentLoaded",
    () => {
      const knownClasses = new Set<string>();
      const knownIds = new Set<string>();

      const collect = (roots: Element[]) => {
        const classes: string[] = [];
        const ids: string[] = [];
        const visit = (el: Element) => {
          if (IGNORED.has(el.nodeName)) return;
          const id = el.id;
          if (id && !knownIds.has(id)) {
            knownIds.add(id);
            ids.push(id);
          }
          for (let i = 0; i < el.classList.length; i++) {
            const c = el.classList[i];
            if (!knownClasses.has(c)) {
              knownClasses.add(c);
              classes.push(c);
            }
          }
        };
        for (const root of roots) {
          visit(root);
          const all = root.querySelectorAll("[id],[class]");
          for (let i = 0; i < all.length; i++) visit(all[i]);
        }
        if (classes.length > 0 || ids.length > 0) ask({ classes, ids });
      };

      collect([document.documentElement]);

      // New elements: collected for 25 ms (at most a second), then asked about.
      let pending = new Set<Element>();
      let soon: ReturnType<typeof setTimeout> | undefined;
      let latest: ReturnType<typeof setTimeout> | undefined;
      const flush = () => {
        clearTimeout(soon);
        clearTimeout(latest);
        soon = latest = undefined;
        const roots = [...pending];
        pending = new Set();
        collect(roots);
      };
      new MutationObserver((mutations) => {
        for (const m of mutations) {
          if (m.type === "attributes" && m.target instanceof Element) pending.add(m.target);
          m.addedNodes.forEach((node) => {
            if (node instanceof Element) pending.add(node);
          });
        }
        if (pending.size > 512) return flush();
        clearTimeout(soon);
        soon = setTimeout(flush, 25);
        latest ??= setTimeout(flush, 1000);
      }).observe(document.documentElement, {
        attributes: true,
        attributeFilter: ["class", "id"],
        childList: true,
        subtree: true,
      });
    },
    { once: true, passive: true },
  );
}
