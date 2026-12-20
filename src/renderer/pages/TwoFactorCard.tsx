import { useEffect, useState, type FormEvent } from "react";
import { t } from "@shared/i18n";
import type { OtpEntry } from "@shared/otp";
import { api, useLive } from "./api";
import { Card } from "./ui";

/**
 * Settings → Two-factor codes. The page only ever sees codes: the secrets
 * stay in the main process (src/main/authenticator.ts), sealed with the
 * passphrase.
 */
export function TwoFactorCard() {
  const [status, reload] = useLive(api.otpStatus, ["otp"]);
  const [entries, setEntries] = useState<OtpEntry[]>([]);
  const [message, setMessage] = useState<{ text: string; warn: boolean } | null>(null);
  const [adding, setAdding] = useState(false);

  // The codes change every 30 seconds: asked for every second while shown.
  const unlocked = !!status?.unlocked;
  useEffect(() => {
    if (!unlocked) return;
    let alive = true;
    const load = () =>
      void api.otpList().then((list) => {
        if (alive) setEntries(list);
      });
    load();
    const timer = setInterval(() => {
      if (document.visibilityState === "visible") load();
    }, 1000);
    return () => {
      alive = false;
      clearInterval(timer);
    };
  }, [unlocked]);
  const shown = unlocked ? entries : [];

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

  const description =
    "Codes for signing in with two-factor authentication, sealed with a passphrase only you know — on top of your system's keyring. Locks itself after 5 minutes, and when the screen locks.";

  if (!status)
    return (
      <Card id="two-factor" title="Two-factor codes" description={description}>
        {null}
      </Card>
    );

  return (
    <Card id="two-factor" title="Two-factor codes" description={description}>
      {!status.exists ? (
        <CreateForm onDone={reload} />
      ) : !status.unlocked ? (
        <UnlockForm wait={status.wait} onDone={reload} />
      ) : (
        <>
          <div className="flex flex-wrap items-center gap-2 border-b border-(--mb-border) px-5 py-3.5">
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
            <span className="flex-1" />
            <button
              type="button"
              className="mb-btn mb-btn-ghost"
              onClick={() => void api.otpLock()}
            >
              Lock
            </button>
          </div>
          {adding && <AddForm onAdded={added} />}
          {message && (
            <p
              className={`m-0 border-b border-(--mb-border) px-5 py-3 text-sm ${message.warn ? "text-(--mb-warning)" : "text-(--mb-success)"}`}
              role="status"
            >
              {message.text}
            </p>
          )}
          {shown.length ? (
            <ul
              className="m-0 max-h-[28rem] list-none overflow-auto p-0"
              aria-label="Two-factor codes"
            >
              {shown.map((e) => (
                <CodeRow
                  key={e.id}
                  entry={e}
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
            <p className="m-0 px-5 py-3.5 text-xs text-(--mb-text-muted)">
              No accounts yet. Add one with its setup link or QR code, or import Google
              Authenticator's export (a picture of its QR code) or Proton Authenticator's export
              file.
            </p>
          )}
          <PasskeyList />
          <Manage />
        </>
      )}
    </Card>
  );
}

function CodeRow({ entry: e, onCopied }: { entry: OtpEntry; onCopied: () => void }) {
  const half = e.digits / 2;
  const code = e.code
    ? `${e.code.slice(0, Math.ceil(half))} ${e.code.slice(Math.ceil(half))}`
    : "––– –––";
  return (
    <li className="flex items-center gap-3 border-b border-(--mb-border) px-5 py-2.5 text-sm last:border-b-0">
      <div className="min-w-0 flex-1">
        <div className="truncate">{e.issuer || e.account}</div>
        {e.issuer && <div className="truncate text-xs text-(--mb-text-muted)">{e.account}</div>}
      </div>
      <code className="text-lg tracking-wider tabular-nums" translate="no">
        {code}
      </code>
      {e.type === "totp" ? (
        <span
          className="w-8 text-right text-xs text-(--mb-text-muted) tabular-nums"
          aria-label={`${e.remaining} seconds left`}
          translate="no"
        >
          {e.remaining}s
        </span>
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
      <button
        type="button"
        className="mb-btn mb-btn-ghost mb-btn-sm"
        aria-label={`Delete ${e.issuer || e.account}`}
        onClick={() => {
          if (
            window.confirm(
              t(
                "Delete the two-factor account {0}? Without it, you may not be able to sign in there.",
                e.issuer || e.account,
              ),
            )
          )
            void api.otpRemove(e.id);
        }}
      >
        Delete
      </button>
    </li>
  );
}

function AddForm({
  onAdded,
}: {
  onAdded: (r: { added: number; found: number; error?: string }) => void;
}) {
  const [text, setText] = useState("");
  const submit = (ev: FormEvent) => {
    ev.preventDefault();
    void api.otpAdd(text).then((r) => {
      onAdded(r);
      if (r.added) setText("");
    });
  };
  return (
    <form
      className="flex flex-col gap-2 border-b border-(--mb-border) px-5 py-3.5"
      onSubmit={submit}
    >
      <textarea
        className="mb-input min-h-20 font-mono text-xs"
        placeholder="otpauth://totp/… or otpauth-migration://…"
        aria-label="Setup link"
        autoComplete="off"
        spellCheck={false}
        value={text}
        onChange={(e) => setText(e.target.value)}
      />
      <div>
        <button type="submit" className="mb-btn" disabled={!text.trim()}>
          Add
        </button>
      </div>
    </form>
  );
}

function PassphraseField({
  label,
  value,
  onChange,
  autoFocus,
  newPassword,
}: {
  label: string;
  value: string;
  onChange: (v: string) => void;
  autoFocus?: boolean;
  newPassword?: boolean;
}) {
  return (
    <input
      className="mb-input min-w-48 flex-1"
      type="password"
      placeholder={label}
      aria-label={label}
      autoComplete={newPassword ? "new-password" : "current-password"}
      autoFocus={autoFocus}
      value={value}
      onChange={(e) => onChange(e.target.value)}
    />
  );
}

function CreateForm({ onDone }: { onDone: () => void }) {
  const [a, setA] = useState("");
  const [b, setB] = useState("");
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  const submit = (ev: FormEvent) => {
    ev.preventDefault();
    if (a !== b) return setError("The two passphrases differ.");
    setBusy(true);
    void api.otpCreate(a).then((err) => {
      setBusy(false);
      if (err) setError(err);
      else onDone();
    });
  };
  return (
    <form className="flex flex-col gap-2 px-5 py-3.5" onSubmit={submit}>
      <p className="m-0 text-sm">
        Choose a passphrase for your two-factor codes. Nobody can recover it — not Luma, not anyone
        — so keep it somewhere safe.
      </p>
      <div className="flex flex-wrap gap-2">
        <PassphraseField label="Passphrase" value={a} onChange={setA} newPassword />
        <PassphraseField label="Repeat the passphrase" value={b} onChange={setB} newPassword />
        <button type="submit" className="mb-btn" disabled={busy || !a || !b}>
          Set up
        </button>
      </div>
      {error && <p className="m-0 text-sm text-(--mb-warning)">{error}</p>}
    </form>
  );
}

function UnlockForm({ wait, onDone }: { wait: number; onDone: () => void }) {
  const [pass, setPass] = useState("");
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  const submit = (ev: FormEvent) => {
    ev.preventDefault();
    setBusy(true);
    void api.otpUnlock(pass).then((err) => {
      setBusy(false);
      setPass("");
      if (err) setError(err);
      onDone();
    });
  };
  return (
    <form className="flex flex-wrap items-center gap-2 px-5 py-3.5" onSubmit={submit}>
      <PassphraseField label="Passphrase" value={pass} onChange={setPass} autoFocus />
      <button type="submit" className="mb-btn" disabled={busy || !pass || wait > 0}>
        Unlock
      </button>
      {(error || wait > 0) && (
        <p className="m-0 w-full text-sm text-(--mb-warning)" role="alert">
          {wait > 0 ? `Too many wrong tries — wait ${wait} seconds.` : error}
        </p>
      )}
    </form>
  );
}

function Manage() {
  const [open, setOpen] = useState(false);
  const [current, setCurrent] = useState("");
  const [next, setNext] = useState("");
  const [note, setNote] = useState("");
  if (!open)
    return (
      <div className="border-t border-(--mb-border) px-5 py-2.5">
        <button
          type="button"
          className="mb-btn mb-btn-ghost mb-btn-sm"
          onClick={() => setOpen(true)}
        >
          Change passphrase…
        </button>
      </div>
    );
  return (
    <form
      className="flex flex-wrap items-center gap-2 border-t border-(--mb-border) px-5 py-3"
      onSubmit={(ev) => {
        ev.preventDefault();
        void api.otpChangePassphrase(current, next).then((err) => {
          setNote(err ?? "Passphrase changed.");
          if (!err) {
            setCurrent("");
            setNext("");
          }
        });
      }}
    >
      <PassphraseField label="Current passphrase" value={current} onChange={setCurrent} />
      <PassphraseField label="New passphrase" value={next} onChange={setNext} newPassword />
      <button type="submit" className="mb-btn" disabled={!current || !next}>
        Change
      </button>
      <button
        type="button"
        className="mb-btn mb-btn-ghost"
        onClick={() => {
          if (
            window.confirm(
              t(
                "Delete all two-factor codes? Without them, you may not be able to sign in to those accounts. This can't be undone.",
              ),
            )
          )
            void api.otpErase();
        }}
      >
        Delete all…
      </button>
      {note && <p className="m-0 w-full text-sm text-(--mb-text-muted)">{note}</p>}
    </form>
  );
}

/** Luma's own passkeys (macOS, Linux; Windows keeps its own in Windows Hello). */
function PasskeyList() {
  const [list, reload] = useLive(api.passkeys, ["otp"]);
  if (!list?.length) return null;
  return (
    <div className="border-t border-(--mb-border)">
      <h3 className="m-0 px-5 pt-3 text-sm font-semibold">Passkeys</h3>
      <ul className="m-0 list-none p-0" aria-label="Passkeys">
        {list.map((p) => (
          <li key={p.id} className="flex items-center gap-3 px-5 py-2 text-sm">
            <div className="min-w-0 flex-1">
              <div className="truncate">{p.rpId}</div>
              <div className="truncate text-xs text-(--mb-text-muted)">{p.userName}</div>
            </div>
            {p.alg !== -7 && (
              <span className="text-xs text-(--mb-success)" title="ML-DSA (FIPS 204)">
                Post-quantum
              </span>
            )}
            <button
              type="button"
              className="mb-btn mb-btn-ghost mb-btn-sm"
              aria-label={`Delete ${p.rpId}`}
              onClick={() => {
                if (
                  window.confirm(
                    t(
                      "Delete the passkey for {0}? You then need another way to sign in there.",
                      p.rpId,
                    ),
                  )
                )
                  void api.removePasskey(p.id).then(reload);
              }}
            >
              Delete
            </button>
          </li>
        ))}
      </ul>
    </div>
  );
}
