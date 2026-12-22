/**
 * Two-factor codes (moon://authenticator): the accounts as tiles with their
 * codes, hidden until shown (a click on the code, or "Show codes"), and the
 * passkeys below. The page only ever gets codes; the secrets stay in the
 * main process (src/main/authenticator.ts).
 */
import { useEffect, useState } from "react";
import { t } from "@shared/i18n";
import type { OtpEntry } from "@shared/otp";
import { api, useLive } from "./api";
import { AddForm, Backup, CreateForm, Manage, PasskeyList, UnlockForm } from "./TwoFactorCard";
import { Card, PageShell } from "./ui";

const HIDE_KEY = "luma.otp.hideCodes";

function remembered(): boolean {
  try {
    return localStorage.getItem(HIDE_KEY) !== "no";
  } catch {
    return true;
  }
}

/** A soft colour per account, from its name. */
function hue(name: string): number {
  let h = 0;
  for (const ch of name) h = (h * 31 + ch.charCodeAt(0)) % 360;
  return h;
}

export function AuthenticatorPage() {
  const [status, reload] = useLive(api.otpStatus, ["otp"]);
  const [entries, setEntries] = useState<OtpEntry[]>([]);
  const [message, setMessage] = useState<{ text: string; warn: boolean } | null>(null);
  const [adding, setAdding] = useState(false);
  const [query, setQuery] = useState("");
  const [hide, setHide] = useState(remembered);
  const [revealed, setRevealed] = useState<Set<string>>(new Set());

  const unlocked = !!status?.unlocked;
  useEffect(() => {
    if (!unlocked) return;
    let alive = true;
    // Looking at the page doesn't keep the vault open; using it does.
    let active = true;
    const used = () => (active = true);
    window.addEventListener("pointerdown", used);
    window.addEventListener("keydown", used);
    const load = () => {
      void api.otpList(active).then((list) => {
        if (alive) setEntries(list);
      });
      active = false;
    };
    load();
    const timer = setInterval(() => {
      if (document.visibilityState === "visible") load();
    }, 1000);
    return () => {
      alive = false;
      clearInterval(timer);
      window.removeEventListener("pointerdown", used);
      window.removeEventListener("keydown", used);
    };
  }, [unlocked]);

  // Leaving the tab hides the codes shown one by one again.
  useEffect(() => {
    const away = () => {
      if (document.visibilityState === "hidden") setRevealed(new Set());
    };
    document.addEventListener("visibilitychange", away);
    return () => document.removeEventListener("visibilitychange", away);
  }, []);

  const toggleHide = () => {
    const next = !hide;
    setHide(next);
    setRevealed(new Set());
    try {
      localStorage.setItem(HIDE_KEY, next ? "yes" : "no");
    } catch {
      // only a convenience
    }
  };

  const added = (r: { added: number; found: number; error?: string } | null) => {
    if (!r) return;
    if (r.error && !r.added) setMessage({ text: r.error, warn: true });
    else
      setMessage({
        text:
          r.added === r.found
            ? `Added ${r.added} accounts.`
            : `Added ${r.added} accounts; ${r.found - r.added} were here already.`,
        warn: false,
      });
    setAdding(false);
  };

  const q = query.trim().toLowerCase();
  const list = (unlocked ? entries : []).filter(
    (e) => !q || e.issuer.toLowerCase().includes(q) || e.account.toLowerCase().includes(q),
  );

  return (
    <PageShell
      title="Two-factor codes"
      subtitle="Sealed with your passphrase and your system's keyring. Locks itself after 5 minutes and when the screen locks."
      actions={
        unlocked ? (
          <div className="flex flex-wrap items-center gap-2">
            <button type="button" className="mb-btn mb-btn-ghost" onClick={toggleHide}>
              {hide ? "Show codes" : "Hide codes"}
            </button>
            <button
              type="button"
              className="mb-btn mb-btn-ghost"
              onClick={() => void api.otpLock()}
            >
              Lock
            </button>
          </div>
        ) : undefined
      }
    >
      {!status ? null : !status.exists ? (
        <Card title="Set up">
          <CreateForm onDone={reload} />
        </Card>
      ) : !status.unlocked ? (
        <Card title="Locked">
          <UnlockForm wait={status.wait} onDone={reload} />
        </Card>
      ) : (
        <>
          <div className="flex flex-wrap items-center gap-2">
            <input
              className="mb-input min-w-48 flex-1"
              type="search"
              placeholder={`Search ${entries.length} accounts`}
              aria-label="Search two-factor accounts"
              value={query}
              onChange={(e) => setQuery(e.target.value)}
            />
            <button
              type="button"
              className="mb-btn mb-btn-ghost"
              onClick={() => setAdding((a) => !a)}
            >
              Add with a link…
            </button>
            <button
              type="button"
              className="mb-btn mb-btn-ghost"
              onClick={() => void api.otpImportFile().then(added)}
            >
              Import from a file or QR picture…
            </button>
          </div>
          {adding && (
            <Card>
              <AddForm onAdded={added} />
            </Card>
          )}
          {message && (
            <p
              className={`m-0 text-sm ${message.warn ? "text-(--mb-warning)" : "text-(--mb-success)"}`}
              role="status"
            >
              {message.text}
            </p>
          )}
          {list.length ? (
            <ul
              className="m-0 grid list-none grid-cols-[repeat(auto-fill,minmax(17rem,1fr))] gap-3 p-0"
              aria-label="Two-factor codes"
            >
              {list.map((e) => (
                <CodeTile
                  key={e.id}
                  entry={e}
                  hidden={hide && !revealed.has(e.id)}
                  onReveal={() =>
                    setRevealed((r) => {
                      const next = new Set(r);
                      if (next.has(e.id)) next.delete(e.id);
                      else next.add(e.id);
                      return next;
                    })
                  }
                  onCopied={() =>
                    setMessage({
                      text: "Copied — cleared from the clipboard in 30 seconds.",
                      warn: false,
                    })
                  }
                />
              ))}
            </ul>
          ) : (
            <Card>
              <p className="m-0 px-5 py-4 text-sm text-(--mb-text-muted)">
                {entries.length
                  ? "No account matches."
                  : "No accounts yet. Set up two-factor authentication on a site: Luma offers to add its QR code by itself. Or import Google Authenticator's export (a picture of its QR code) or Proton Authenticator's export file."}
              </p>
            </Card>
          )}
          <Card title="Passkeys">
            <PasskeyList />
          </Card>
          {status.muted > 0 && (
            <Card title="Sites without codes">
              <div className="flex flex-wrap items-center gap-3 px-5 py-3.5 text-sm">
                <span className="flex-1 text-(--mb-text-muted)">
                  {`Luma doesn't ask for codes on ${status.muted} sites.`}
                </span>
                <button
                  type="button"
                  className="mb-btn mb-btn-ghost"
                  onClick={() => void api.otpUnmuteAll()}
                >
                  Ask everywhere again
                </button>
              </div>
            </Card>
          )}
          <Card title="Backup">
            <Backup />
          </Card>
          <Card title="Passphrase">
            <Manage />
          </Card>
        </>
      )}
    </PageShell>
  );
}

function CodeTile({
  entry: e,
  hidden,
  onReveal,
  onCopied,
}: {
  entry: OtpEntry;
  hidden: boolean;
  onReveal: () => void;
  onCopied: () => void;
}) {
  const name = e.issuer || e.account || "?";
  const split = Math.ceil(e.digits / 2);
  const code = !e.code
    ? "––– –––"
    : hidden
      ? `${"•".repeat(split)} ${"•".repeat(e.digits - split)}`
      : `${e.code.slice(0, split)} ${e.code.slice(split)}`;
  const left = e.type === "totp" ? e.remaining / e.period : 1;
  const r = 14;
  const circumference = 2 * Math.PI * r;
  return (
    <li className="mb-glass flex flex-col gap-3 p-4">
      <div className="flex items-center gap-3">
        <span
          aria-hidden
          className="grid size-9 shrink-0 place-items-center rounded-full text-sm font-semibold text-white"
          style={{ background: `hsl(${hue(name)} 45% 45%)` }}
        >
          {name.slice(0, 1).toUpperCase()}
        </span>
        <div className="min-w-0 flex-1">
          <div className="truncate text-sm font-semibold">{name}</div>
          {e.issuer && e.account && (
            <div className="truncate text-xs text-(--mb-text-muted)">{e.account}</div>
          )}
        </div>
        <button
          type="button"
          className="mb-btn mb-btn-ghost mb-btn-sm"
          aria-label={`Delete ${name}`}
          onClick={() => {
            if (
              window.confirm(
                t(
                  "Delete the two-factor account {0}? Without it, you may not be able to sign in there.",
                  name,
                ),
              )
            )
              void api.otpRemove(e.id);
          }}
        >
          Delete
        </button>
      </div>
      <div className="flex items-center gap-3">
        <button
          type="button"
          className="flex-1 cursor-pointer rounded-lg border-0 bg-transparent p-0 text-left font-mono text-[1.5rem] tracking-[0.06em] whitespace-nowrap text-(--mb-text) tabular-nums"
          translate="no"
          aria-label={hidden ? `Show the code for ${name}` : `Code for ${name}`}
          onClick={onReveal}
        >
          {code}
        </button>
        {e.type === "totp" ? (
          <svg
            width="34"
            height="34"
            viewBox="0 0 34 34"
            aria-label={`${e.remaining} seconds left`}
          >
            <circle cx="17" cy="17" r={r} fill="none" stroke="var(--mb-border)" strokeWidth="3" />
            <circle
              cx="17"
              cy="17"
              r={r}
              fill="none"
              stroke={e.remaining <= 5 ? "var(--mb-warning)" : "var(--mb-accent)"}
              strokeWidth="3"
              strokeLinecap="round"
              strokeDasharray={circumference}
              strokeDashoffset={circumference * (1 - left)}
              transform="rotate(-90 17 17)"
              style={{ transition: "stroke-dashoffset 1s linear" }}
            />
            <text x="17" y="21" textAnchor="middle" fontSize="10" fill="var(--mb-text-muted)">
              {e.remaining}
            </text>
          </svg>
        ) : (
          <button
            type="button"
            className="mb-btn mb-btn-ghost mb-btn-sm"
            onClick={() => void api.otpNext(e.id)}
          >
            Next code
          </button>
        )}
        <button
          type="button"
          className="mb-btn mb-btn-ghost mb-btn-sm"
          disabled={!e.code}
          onClick={() => void api.otpCopy(e.id).then((ok) => ok && onCopied())}
        >
          Copy
        </button>
      </div>
    </li>
  );
}
