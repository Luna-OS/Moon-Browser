import { useState, type FormEvent } from "react";
import { t } from "@shared/i18n";
import { api, useLive } from "./api";
import { Card } from "./ui";

/**
 * Settings → Two-factor codes: where they are (their own tab,
 * moon://authenticator), and the parts that page shares with it. The pages
 * only ever see codes: the secrets stay in the main process
 * (src/main/authenticator.ts), sealed with the passphrase.
 */
export function TwoFactorCard() {
  const [status] = useLive(api.otpStatus, ["otp"]);
  return (
    <Card
      id="two-factor"
      title="Two-factor codes & passkeys"
      description="Sealed with a passphrase only you know, on top of your system's keyring. Sites' setup QR codes are added in one click, and codes fill in when a site asks."
    >
      <div className="flex flex-wrap items-center gap-2 px-5 py-3.5">
        <span className="flex-1 text-sm text-(--mb-text-muted)">
          {!status?.exists ? "Not set up yet." : status.unlocked ? "Unlocked." : "Locked."}
        </span>
        <button
          type="button"
          className="mb-btn mb-btn-primary"
          onClick={() => void api.openUrl("moon://authenticator/", "foreground")}
        >
          Open two-factor codes
        </button>
      </div>
    </Card>
  );
}

export function AddForm({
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
        <button type="submit" className="mb-btn mb-btn-primary" disabled={!text.trim()}>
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

export function CreateForm({ onDone }: { onDone: () => void }) {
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
        <button type="submit" className="mb-btn mb-btn-primary" disabled={busy || !a || !b}>
          Set up
        </button>
      </div>
      {error && <p className="m-0 text-sm text-(--mb-warning)">{error}</p>}
    </form>
  );
}

export function UnlockForm({ wait, onDone }: { wait: number; onDone: () => void }) {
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
      <button type="submit" className="mb-btn mb-btn-primary" disabled={busy || !pass || wait > 0}>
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

export function Manage() {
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
      <button type="submit" className="mb-btn mb-btn-primary" disabled={!current || !next}>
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
export function PasskeyList() {
  const [list, reload] = useLive(api.passkeys, ["otp"]);
  const windows = navigator.userAgent.includes("Windows");
  return (
    <div>
      {windows ? (
        <div className="flex flex-wrap items-center gap-3 px-5 py-3.5 text-sm">
          <span className="min-w-60 flex-1 text-(--mb-text-muted)">
            On Windows, Windows Hello keeps your passkeys. You find them in the Windows settings.
          </span>
          <button
            type="button"
            className="mb-btn mb-btn-ghost"
            onClick={() => void api.systemPasskeys()}
          >
            Open the Windows settings
          </button>
        </div>
      ) : (
        !list?.length && (
          <p className="m-0 px-5 py-3.5 text-sm text-(--mb-text-muted)">
            No passkeys yet. Create one on a site that offers them: Luma keeps it here.
          </p>
        )
      )}
      <ul className="m-0 list-none p-0" aria-label="Passkeys">
        {(list ?? []).map((p) => (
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

/**
 * An encrypted backup of the codes and passkeys: a file that opens only
 * with the passphrase (on this computer or another), and restoring one.
 */
export function Backup() {
  const [restoring, setRestoring] = useState(false);
  const [pass, setPass] = useState("");
  const [note, setNote] = useState<{ text: string; warn: boolean } | null>(null);
  return (
    <div className="flex flex-col gap-2 px-5 py-3.5">
      <p className="m-0 text-sm text-(--mb-text-muted)">
        A backup is encrypted with your passphrase: keep it somewhere safe — on another disk or a
        USB stick — so a lost computer doesn't lock you out of your accounts.
      </p>
      <div className="flex flex-wrap items-center gap-2">
        <button
          type="button"
          className="mb-btn mb-btn-primary"
          onClick={() =>
            void api.otpSaveBackup().then((ok) => {
              if (ok)
                setNote({ text: "Backup saved. It opens only with your passphrase.", warn: false });
            })
          }
        >
          Save an encrypted backup…
        </button>
        <button
          type="button"
          className="mb-btn mb-btn-ghost"
          onClick={() => setRestoring((r) => !r)}
        >
          Restore from a backup…
        </button>
      </div>
      {restoring && (
        <form
          className="flex flex-wrap items-center gap-2"
          onSubmit={(ev) => {
            ev.preventDefault();
            void api.otpRestoreBackup(pass).then((r) => {
              setPass("");
              if (!r) return;
              if ("error" in r) setNote({ text: r.error, warn: true });
              else {
                setNote({
                  text: `Restored ${r.accounts} accounts and ${r.passkeys} passkeys.`,
                  warn: false,
                });
                setRestoring(false);
              }
            });
          }}
        >
          <PassphraseField
            label="The backup's passphrase"
            value={pass}
            onChange={setPass}
            autoFocus
          />
          <button type="submit" className="mb-btn mb-btn-primary" disabled={!pass}>
            Choose the backup…
          </button>
        </form>
      )}
      {note && (
        <p
          className={`m-0 text-sm ${note.warn ? "text-(--mb-warning)" : "text-(--mb-success)"}`}
          role="status"
        >
          {note.text}
        </p>
      )}
    </div>
  );
}
