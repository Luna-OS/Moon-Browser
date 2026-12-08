/**
 * Luma Shield, the built-in ad and tracker blocker: Brave's adblock-rust
 * engine (uBlock Origin–compatible filter syntax, including cosmetic
 * filters and scriptlets; native/shield) wired into Electron's request
 * pipeline.
 *
 * The engine lives in the main process. Filter lists are downloaded in the
 * background, parsed in a utility process and cached in the profile, so
 * later starts load the ready engine from disk in a few milliseconds.
 */
import { ipcMain, session, utilityProcess, type IpcMainInvokeEvent } from "electron";
import { mkdir, readFile, rename, rm, writeFile } from "node:fs/promises";
import { blocksWholePage } from "@shared/security";
import type { AdblockStatus } from "@shared/types";
import { isTrusted, listsFor, MOON_FIXES, MOON_FIXES_ID, RESOURCES_URL } from "./adblock-config";
import { adblockWorker, profilePath } from "./paths";
import { shieldNative, type ShieldEngine } from "./shield-native";

/** The IPC channel of the cosmetic-filter preload (src/preload/shield.ts). */
export const COSMETICS_CHANNEL = "luma:shield-cosmetics";

/** The cache's files; a new engine format gets new names. */
const ENGINE_FILE = "shield.bin";
const RESOURCES_FILE = "shield-resources.json";
const META_FILE = "shield-meta.json";

const UPDATE_EVERY = 3 * 24 * 60 * 60 * 1000;
const RETRY_AFTER = 30 * 60 * 1000;

interface CacheMeta {
  updatedAt: number;
  lists: string[];
}

export type BlockDecision = { cancel: true } | { redirectURL: string } | null;

export class Adblocker {
  private engine: ShieldEngine | null = null;
  /** Per frame: the page's exceptions to generic hiding rules. */
  private frames = new Map<string, { url: string; exceptions: string[]; generichide: boolean }>();
  private updating: Promise<void> | null = null;
  private updatedAt: number | null = null;
  private lists: string[] = [];
  private error: string | null = null;
  private timer: NodeJS.Timeout | null = null;

  constructor(
    private readonly options: {
      annoyances: () => boolean;
      totalBlocked: () => number;
      onChange: () => void;
    },
  ) {}

  get ready(): boolean {
    return this.engine !== null;
  }

  async start(): Promise<void> {
    await this.loadCache();
    this.scheduleUpdate(this.isStale() ? 5_000 : this.nextUpdateIn());
  }

  status(enabled: boolean): AdblockStatus {
    return {
      enabled,
      ready: this.ready,
      updating: this.updating !== null,
      updatedAt: this.updatedAt,
      error: this.error,
      lists: listsFor(this.options.annoyances()).map((l) => l.name),
      totalBlocked: this.options.totalBlocked(),
    };
  }

  /** Called when the list selection changed (annoyances on/off). */
  listsChanged(): void {
    if (this.isStale()) void this.update();
  }

  /** Blocking decision for one sub-resource request of a page. */
  match(url: string, type: string, contextUrl: string): BlockDecision {
    if (!this.engine) return null;
    const result = this.engine.check(url, contextUrl, type);
    if (!result.block) return null;
    return result.redirect ? { redirectURL: result.redirect } : { cancel: true };
  }

  /**
   * The rule that marks a page itself as dangerous (malware, scams, pure
   * tracking hosts), or null. Only whole-host and $document rules count.
   */
  pageBlockRule(url: string): string | null {
    if (!this.engine) return null;
    const result = this.engine.check(url, url, "mainFrame");
    if (!result.block || !result.rule) return null;
    return blocksWholePage(result.rule) ? result.rule : null;
  }

  /** Extra Content-Security-Policy directives some filters add to a document. */
  cspFor(url: string, type: string, contextUrl: string): string | undefined {
    if (!this.engine) return undefined;
    return this.engine.csp(url, contextUrl, type) ?? undefined;
  }

  update(): Promise<void> {
    if (this.updating) return this.updating;
    this.updating = this.runUpdate().finally(() => {
      this.updating = null;
      this.options.onChange();
    });
    this.options.onChange();
    return this.updating;
  }

  /**
   * Cosmetic filtering: the Shield preload in each page asks for element
   * hiding rules and scriptlets for its URL, then for the generic rules
   * matching classes and ids that show up in the page. `allowed(sender)`
   * decides whether blocking is active for that page at all.
   */
  registerCosmeticHandlers(allowed: (event: IpcMainInvokeEvent, url: string) => boolean): void {
    ipcMain.handle(
      COSMETICS_CHANNEL,
      (event, url: unknown, found?: { classes?: unknown; ids?: unknown }) => {
        if (!this.engine || typeof url !== "string" || !/^https?:/.test(url)) return;
        if (!allowed(event, url)) return;
        const key = `${event.processId}:${event.frameId}`;
        const strings = (v: unknown) =>
          Array.isArray(v)
            ? v.filter((x): x is string => typeof x === "string").slice(0, 5000)
            : [];

        if (found === undefined) {
          // The page starts: its own rules and scriptlets.
          const cosmetics = this.engine.cosmetics(url);
          this.frames.set(key, {
            url,
            exceptions: cosmetics.exceptions,
            generichide: cosmetics.generichide,
          });
          if (this.frames.size > 500) this.frames.delete(this.frames.keys().next().value!);
          this.hide(event, cosmetics.hideSelectors);
          // In the frame that asked, not the tab's page (an embedded frame's
          // would otherwise run in the page a second time). adblock-rust
          // declares the scriptlets' shared helpers once; the block keeps
          // them out of the page's own global scope.
          const frame = event.senderFrame;
          if (frame && cosmetics.script) {
            frame.executeJavaScript(`{\n${cosmetics.script}\n}`, true).catch(() => {
              // A scriptlet failing on one page must not affect anything else.
            });
          }
          return;
        }

        // Classes and ids that appeared in the page: matching generic rules.
        let page = this.frames.get(key);
        if (!page || page.url !== url) {
          const cosmetics = this.engine.cosmetics(url);
          page = { url, exceptions: cosmetics.exceptions, generichide: cosmetics.generichide };
          this.frames.set(key, page);
        }
        if (page.generichide) return;
        this.hide(
          event,
          this.engine.hiddenSelectors(strings(found.classes), strings(found.ids), page.exceptions),
        );
      },
    );
  }

  private hide(event: IpcMainInvokeEvent, selectors: string[]): void {
    if (selectors.length === 0) return;
    // In chunks: one broken selector would make the browser drop its whole rule.
    const css: string[] = [];
    for (let i = 0; i < selectors.length; i += 100) {
      css.push(`${selectors.slice(i, i + 100).join(",\n")} { display: none !important; }`);
    }
    void event.sender.insertCSS(css.join("\n"), { cssOrigin: "user" });
  }

  private isStale(): boolean {
    const wanted = [...listsFor(this.options.annoyances()).map((l) => l.url), MOON_FIXES_ID];
    const sameLists =
      wanted.length === this.lists.length && wanted.every((u) => this.lists.includes(u));
    return !this.engine || !sameLists || this.nextUpdateIn() <= 0;
  }

  private nextUpdateIn(): number {
    return this.updatedAt ? this.updatedAt + UPDATE_EVERY - Date.now() : 0;
  }

  private scheduleUpdate(delay: number): void {
    if (this.timer) clearTimeout(this.timer);
    this.timer = setTimeout(
      () => {
        void this.update();
      },
      Math.max(1_000, Math.min(delay, 2 ** 31 - 1)),
    );
  }

  private async loadCache(): Promise<void> {
    try {
      const meta = JSON.parse(
        await readFile(profilePath("adblock", META_FILE), "utf8"),
      ) as CacheMeta;
      const data = await readFile(profilePath("adblock", ENGINE_FILE));
      const engine = shieldNative().Engine.deserialize(data);
      const resources = await readFile(profilePath("adblock", RESOURCES_FILE), "utf8").catch(
        () => null,
      );
      if (resources) engine.useResources(resources);
      this.engine = engine;
      this.updatedAt = typeof meta.updatedAt === "number" ? meta.updatedAt : 0;
      this.lists = Array.isArray(meta.lists) ? meta.lists : [];
    } catch (err) {
      // No cache yet, or one from another engine version: fetch fresh lists.
      if ((err as NodeJS.ErrnoException).code !== "ENOENT") {
        console.warn("[adblock] cache unusable:", String(err));
      }
      this.engine = null;
    }
    // The Ghostery engine's cache, from before 0.1.50.
    for (const old of ["engine.bin", "meta.json"]) {
      void rm(profilePath("adblock", old), { force: true });
    }
    this.options.onChange();
  }

  private async runUpdate(): Promise<void> {
    const lists = listsFor(this.options.annoyances());
    try {
      // A separate in-memory session: list downloads carry no cookies and
      // don't pass through the browsing sessions' request filters.
      const ses = session.fromPartition("moon-updates");
      ses.setSpellCheckerEnabled(false);
      const fetchText = async (url: string) => {
        const res = await ses.fetch(url, { cache: "no-store" });
        if (!res.ok) throw new Error(`${url}: HTTP ${res.status}`);
        return res.text();
      };
      const [texts, resources] = await Promise.all([
        Promise.all(lists.map((l) => fetchText(l.url))),
        fetchText(RESOURCES_URL).catch(() => null),
      ]);
      const parsed = await parseInWorker(
        [
          ...texts.map((text, i) => ({ text, trusted: isTrusted(lists[i]) })),
          { text: MOON_FIXES, trusted: true },
        ],
        resources,
      );
      const engine = shieldNative().Engine.deserialize(parsed.data);
      if (parsed.resources) engine.useResources(parsed.resources);
      await mkdir(profilePath("adblock"), { recursive: true });
      const save = async (name: string, data: Uint8Array | string) => {
        await writeFile(profilePath("adblock", `${name}.tmp`), data);
        await rename(profilePath("adblock", `${name}.tmp`), profilePath("adblock", name));
      };
      await save(ENGINE_FILE, parsed.data);
      if (parsed.resources) await save(RESOURCES_FILE, parsed.resources);
      const meta: CacheMeta = {
        updatedAt: Date.now(),
        lists: [...lists.map((l) => l.url), MOON_FIXES_ID],
      };
      await save(META_FILE, JSON.stringify(meta));
      this.engine = engine;
      this.frames.clear();
      this.updatedAt = meta.updatedAt;
      this.lists = meta.lists;
      this.error = null;
      this.scheduleUpdate(UPDATE_EVERY);
    } catch (err) {
      this.error = err instanceof Error ? err.message : String(err);
      console.warn("[adblock] update failed:", this.error);
      this.scheduleUpdate(RETRY_AFTER);
    }
  }
}

function parseInWorker(
  lists: { text: string; trusted: boolean }[],
  resources: string | null,
): Promise<{ data: Uint8Array; resources: string | null }> {
  return new Promise((resolve, reject) => {
    const child = utilityProcess.fork(adblockWorker, [], {
      serviceName: "Luma filter lists",
      stdio: "inherit",
    });
    let settled = false;
    child.once(
      "message",
      (msg: { ok: boolean; data?: Uint8Array; resources?: string | null; error?: string }) => {
        settled = true;
        child.kill();
        if (msg.ok && msg.data) {
          resolve({ data: new Uint8Array(msg.data), resources: msg.resources ?? null });
        } else {
          reject(new Error(msg.error ?? "filter lists could not be parsed"));
        }
      },
    );
    child.once("exit", (code) => {
      if (!settled) reject(new Error(`filter list worker exited with code ${code}`));
    });
    child.postMessage({ lists, resources });
  });
}
