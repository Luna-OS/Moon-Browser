/**
 * Runs in an Electron utility process: parses the filter lists into a
 * blocking engine and hands back its serialized form, and converts uBlock
 * Origin's resources. Parsing never blocks the browser this way, and a
 * crash in it can't take the browser down.
 */
import { popupFilters } from "@shared/popup-filters";
import { shieldNative } from "./shield-native";

interface Job {
  lists: { text: string; trusted: boolean }[];
  resources: string | null;
}

process.parentPort.once("message", (event: { data: Job }) => {
  try {
    const { lists, resources } = event.data;
    const shield = shieldNative();
    const engine = shield.Engine.parse(lists);
    // The $popup rules, which the engine leaves out, in an engine of their own.
    const popups = shield.Engine.parse(
      lists.map((l) => ({ text: popupFilters(l.text), trusted: l.trusted })),
    );
    const converted = resources ? shield.convertResources(resources) : null;
    process.parentPort.postMessage({
      ok: true,
      data: new Uint8Array(engine.serialize()),
      popups: new Uint8Array(popups.serialize()),
      resources: converted,
    });
  } catch (err) {
    process.parentPort.postMessage({ ok: false, error: String(err) });
  }
});
