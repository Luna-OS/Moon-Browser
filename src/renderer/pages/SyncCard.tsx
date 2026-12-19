/**
 * Settings → Sync: Luma for Android in the same Wi-Fi. Pairing shows a QR
 * code (good for two minutes, once); paired phones can be removed here.
 */
import { useEffect, useState } from "react";
import type { Settings } from "@shared/types";
import { api, useLive } from "./api";
import { Card, Row, Toggle } from "./ui";

export function SyncCard({
  settings,
  set,
}: {
  settings: Settings;
  set: (patch: Partial<Settings>) => void;
}) {
  const [status] = useLive(api.syncStatus, ["sync", "settings"]);
  const [pairing, setPairing] = useState<{ qr: string; expires: number } | null>(null);
  const [now, setNow] = useState(() => Date.now());
  const left = pairing ? Math.max(0, Math.ceil((pairing.expires - now) / 1000)) : 0;

  useEffect(() => {
    if (!pairing) return;
    const timer = setInterval(() => setNow(Date.now()), 1000);
    return () => clearInterval(timer);
  }, [pairing]);

  // A phone paired: the code is used up.
  const devices = status?.devices.length ?? 0;
  const [known, setKnown] = useState(devices);
  if (devices !== known) {
    setKnown(devices);
    if (devices > known) setPairing(null);
  }

  return (
    <Card
      id="sync"
      title="Sync"
      description="Bookmarks, reading list and open tabs with Luma on your phone, whenever both are in the same Wi-Fi. End-to-end encrypted: no server, no account."
    >
      <Toggle
        label="Sync with your phone"
        hint="This computer answers sync requests from your home network only, never from the internet. Windows may ask once whether Luma may use the network."
        checked={settings.syncEnabled}
        onChange={(v) => {
          set({ syncEnabled: v });
          if (!v) setPairing(null);
        }}
      />
      {status && !status.canEncrypt && (
        <Row
          label="Not available here"
          hint="The system has no keyring to keep the sync keys encrypted, so Luma doesn't pair at all rather than keep them unprotected."
        />
      )}
      {settings.syncEnabled && status?.canEncrypt && (
        <Row
          label="Pair a phone"
          hint="Open Luma on your phone → Settings → Sync → Pair with computer, and scan the code. It works once, for two minutes; this computer then asks you to confirm."
        >
          <button
            type="button"
            className="mb-btn mb-btn-primary"
            disabled={!status.listening}
            onClick={() =>
              void api.syncPair().then((p) => {
                setNow(Date.now());
                setPairing(p);
              })
            }
          >
            Show code
          </button>
        </Row>
      )}
      {pairing && left > 0 && (
        <div className="flex flex-col items-center gap-2 border-b border-(--mb-border) px-5 py-4">
          <img
            src={pairing.qr}
            alt="Pairing code"
            width={240}
            height={240}
            className="rounded-xl bg-white p-2"
          />
          <p className="m-0 text-xs text-(--mb-text-muted)">{`Valid for ${left} s`}</p>
        </div>
      )}
      {settings.syncEnabled && status && !status.listening && status.canEncrypt && (
        <Row
          label="Can't listen"
          hint="Another program uses port 47913. Close it, or turn sync off and on again."
        />
      )}
      {status?.devices.map((d) => (
        <Row
          key={d.id}
          label={<span translate="no">{d.name}</span>}
          hint={
            d.lastSync
              ? `Last synced ${new Date(d.lastSync).toLocaleString()} · ${d.tabs} tabs open there`
              : "Paired, not synced yet"
          }
        >
          <button
            type="button"
            className="mb-btn mb-btn-ghost"
            onClick={() => void api.syncRemove(d.id)}
          >
            Remove
          </button>
        </Row>
      ))}
    </Card>
  );
}
